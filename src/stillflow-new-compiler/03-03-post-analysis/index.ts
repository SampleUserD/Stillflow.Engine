import {
  BitmaskTrie,
  CompilationTables,
  DIRTY_ALL,
  DesugaringNode,
  ExpressionNode,
  NodeId,
  SoALoop,
  SoAMaskAnalysis,
} from '@/stillflow-new-compiler/00-00-shared'
import { extract_references_from_expression } from '@/stillflow-new-compiler/02-01-analysis/extract-refs'

const STATIC_GLOBALS = new Set([
  'Math',
  'String',
  'Number',
  'Boolean',
  'JSON',
  'Object',
  'Array',
  'Date',
  'RegExp',
  'Map',
  'Set',
  'console',
  'window',
  'document',
  'undefined',
  'NaN',
  'Infinity',
  'isNaN',
  'isFinite',
  'parseInt',
  'parseFloat',
])

function is_reactive_external_ref(
  ref: string,
  scope: { resolve(name: string): string } | undefined,
  locals: ReadonlySet<string>,
  patched_roots: ReadonlySet<string> | null
): boolean {
  if (ref === '$index' || ref === '$it' || ref.startsWith('$it.')) return false
  const root_id = ref.split('.')[0]
  if (locals.has(root_id) || STATIC_GLOBALS.has(root_id)) return false
  const origin = scope?.resolve(root_id) ?? 'global'
  if (origin !== 'global' && origin !== 'property') return false

  // Если в модуле используются явные вызовы $patch(...), реактивными считаются
  // только те внешние переменные, которые реально мутируются через $patch!
  if (patched_roots.size !== 0) {
    return patched_roots.has(root_id)
  }

  return true
}

export function run_post_analysis(roots: readonly DesugaringNode[], tables: CompilationTables): CompilationTables {
  const global_trie = tables.bitmask_trie
  const soa_masks = new Map<NodeId, SoAMaskAnalysis>()

  // 1. Собираем актуальный BitmaskTrie по уже заинлайненным деревьям
  const register_expr_refs = (expr: ExpressionNode, locals: ReadonlySet<string>): void => {
    const scope = tables.scopes.get(expr.id)

    for (const ref of extract_references_from_expression(expr.expression)) {
      if (is_reactive_external_ref(ref, scope, locals, tables.patched_roots)) {
        global_trie.register(ref.split('.'))
      }
    }
  }

  const collect_trie = (nodes: readonly DesugaringNode[], locals: ReadonlySet<string>): void => {
    for (const node of nodes) {
      if (node.kind === 'dynamic-text') {
        register_expr_refs(node.value, locals)
      } else if (node.kind === 'dynamic-element') {
        for (const attr of Object.values(node.dynamic_attributes)) {
          register_expr_refs(attr, locals)
        }
        collect_trie(node.children, locals)
      } else if (node.kind === 'static-element') {
        collect_trie(node.children, locals)
      } else if (node.kind === 'soa-loop' || node.kind === 'aos-loop') {
        register_expr_refs(node.source, locals)
        collect_trie(node.body, locals)
      } else if (node.kind === 'branch-block') {
        for (const branch of node.branches) {
          if (branch.condition) register_expr_refs(branch.condition, locals)
          collect_trie(branch.body, locals)
        }
      } else if (node.kind === 'local-scope' || node.kind === 'hoisting-scope') {
        const next_locals = new Set(locals)
        const semantics = tables.semantics.get(node.id)

        if (semantics?.kind === 'let-scope') {
          for (const [name, initializer] of Object.entries(semantics.variables)) {
            if (initializer.kind === 'expression') {
              register_expr_refs(initializer, locals)
            }

            next_locals.add(name)
          }
        }

        collect_trie(node.body, next_locals)
      } else if (node.kind === 'subroutine-call') {
        for (const arg of Object.values(node.arguments)) {
          if (arg.kind === 'expression') {
            register_expr_refs(arg, locals)
          }
        }
      } else if (node.kind === 'mount-call') {
        register_expr_refs(node.value, locals)
      } else if (node.kind === 'target-boundary') {
        if (node.context_expression) register_expr_refs(node.context_expression, locals)
        collect_trie(node.body, locals)
      }
    }
  }

  const empty_locals = new Set<string>()

  collect_trie(roots, empty_locals)

  for (const comp_root of tables.desugared_components.values()) {
    collect_trie([comp_root], empty_locals)
  }

  // 2. Считаем маски для каждого SoALoop (разделяя $it.* и внешние реактивные зависимости)
  const build_soa_loop_masks = (loop: SoALoop, locals: ReadonlySet<string>) => {
    const item_trie = new BitmaskTrie()
    const item_masks: Record<string, number> = {}
    const expr_masks = new Map<NodeId, number>()
    const item_expr_masks = new Map<NodeId, number>() // Новое
    const ext_expr_masks = new Map<NodeId, number>()
    let external_mask = 0

    const analyze_expr = (expr: ExpressionNode, current_locals: ReadonlySet<string>): number => {
      const scope = tables.scopes.get(expr.id)
      const refs = extract_references_from_expression(expr.expression)
      let i_mask = 0
      let e_mask = 0

      for (const ref of refs) {
        if (ref === '$index') continue

        if (ref.startsWith('$it.')) {
          const field_path = ref.slice(4)
          const bit = item_trie.register(field_path.split('.'))
          if (bit === DIRTY_ALL) {
            i_mask = DIRTY_ALL
          } else {
            item_masks[field_path] = (item_masks[field_path] ?? 0) | bit
            if (i_mask !== DIRTY_ALL) i_mask |= bit
          }
        } else if (ref === '$it') {
          i_mask = DIRTY_ALL
        } else if (is_reactive_external_ref(ref, scope, current_locals, tables.patched_roots)) {
          const ext_bit = global_trie.get_invalidation_mask(ref.split('.'))

          if (ext_bit !== 0) {
            e_mask = ext_bit === DIRTY_ALL ? DIRTY_ALL : e_mask | ext_bit
            external_mask = ext_bit === DIRTY_ALL ? DIRTY_ALL : external_mask | ext_bit
          }
        }
      }

      item_expr_masks.set(expr.id, i_mask)
      ext_expr_masks.set(expr.id, e_mask)

      return i_mask === DIRTY_ALL || e_mask === DIRTY_ALL ? DIRTY_ALL : i_mask | e_mask
    }

    const visit_body = (nodes: readonly DesugaringNode[], current_locals: ReadonlySet<string>): void => {
      for (const node of nodes) {
        if (node.kind === 'dynamic-text') {
          expr_masks.set(node.value.id, analyze_expr(node.value, current_locals))
        } else if (node.kind === 'dynamic-element') {
          for (const attr_expr of Object.values(node.dynamic_attributes)) {
            expr_masks.set(attr_expr.id, analyze_expr(attr_expr, current_locals))
          }
          visit_body(node.children, current_locals)
        } else if (node.kind === 'static-element') {
          visit_body(node.children, current_locals)
        } else if (node.kind === 'local-scope' || node.kind === 'hoisting-scope') {
          const next_locals = new Set(current_locals)
          const bindings = tables.semantics.get(node.id)!

          if (bindings?.kind === 'let-scope') {
            for (const [binding, initializer] of Object.entries(bindings.variables)) {
              if (initializer.kind === 'expression') {
                analyze_expr(initializer, current_locals)
              }

              next_locals.add(binding)
            }
          }

          visit_body(node.body, next_locals)
        }
      }
    }

    visit_body(loop.body, locals)

    return { item_trie, item_masks, item_expr_masks, expr_masks, external_mask, ext_expr_masks }
  }

  const scan = (nodes: readonly DesugaringNode[], locals: ReadonlySet<string>): void => {
    for (const node of nodes) {
      if (node.kind === 'soa-loop') {
        soa_masks.set(node.id, build_soa_loop_masks(node, locals))
        scan(node.body, locals)
      } else if (node.kind === 'static-element' || node.kind === 'dynamic-element') {
        scan(node.children, locals)
      } else if (node.kind === 'aos-loop') {
        scan(node.body, locals)
      } else if (node.kind === 'local-scope' || node.kind === 'hoisting-scope') {
        const next_locals = new Set(locals)
        const bindings = tables.semantics.get(node.id)!

        if (bindings?.kind === 'let-scope') {
          for (const binding of Object.keys(bindings.variables)) {
            next_locals.add(binding)
          }
        }

        scan(node.body, next_locals)
      } else if (node.kind === 'branch-block') {
        for (const branch of node.branches) {
          scan(branch.body, locals)
        }
      }
    }
  }

  scan(roots, empty_locals)

  for (const comp_root of tables.desugared_components.values()) {
    scan([comp_root], empty_locals)
  }

  return {
    ...tables,
    bitmask_trie: global_trie,
    soa_masks,
  }
}
