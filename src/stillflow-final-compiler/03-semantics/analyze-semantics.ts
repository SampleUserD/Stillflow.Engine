import type { NodeId, SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { ParseResult } from '@/stillflow-final-compiler/02-parse/parse-module'
import { extract_access_path, ReactivePathTrie, type AccessPath } from './path-trie'

export interface SemanticsTable {
  readonly call_graph: ReadonlyMap<SymbolId, ReadonlySet<SymbolId>>
  readonly is_recursive: ReadonlySet<SymbolId>
  readonly is_hoistable: ReadonlySet<SymbolId>
  readonly free_vars: ReadonlyMap<SymbolId, ReadonlySet<SymbolId>>
  // Контекст ($root или $self) -> префиксное дерево путей с 31-битным Bloom-свёртчиком
  readonly path_tries: ReadonlyMap<SymbolId, ReactivePathTrie>
  // NodeId узла Patch -> готовая маска, которую нужно передать в $self / $root при обновлении
  readonly patch_masks: ReadonlyMap<NodeId, number>
}

export function analyze_semantics(parsed: ParseResult): SemanticsTable | Error {
  const { symbols, modules } = parsed

  const call_graph = new Map<SymbolId, Set<SymbolId>>()
  const free_vars = new Map<SymbolId, Set<SymbolId>>()
  const path_tries = new Map<SymbolId, ReactivePathTrie>()
  const patch_masks = new Map<NodeId, number>()

  const get_or_create_trie = (ctx_sym: SymbolId): ReactivePathTrie => {
    let trie = path_tries.get(ctx_sym)

    if (!trie) {
      trie = new ReactivePathTrie()
      path_tries.set(ctx_sym, trie)
    }

    return trie
  }

  /**
   * Извлекает все мутируемые пути (AccessPath) из выражения внутри $patch($self, expr)
   * и выделяет им биты в ReactivePathTrie соответствующего контекста.
   */
  const register_patch_mutation = (ctx_sym: SymbolId, expr: ExpressionIR): number | Error => {
    const trie = get_or_create_trie(ctx_sym)
    const paths = extract_mutated_paths(expr)
    let combined_mask = 0

    for (const path of paths) {
      const bit = trie.allocate_mutation_bit(path)

      if (bit instanceof Error) {
        return bit
      }

      combined_mask |= bit
    }

    return combined_mask
  }

  // Рекурсивный обход ExpressionIR
  const walk_expr = (
    expr: ExpressionIR,
    bound_locals: ReadonlySet<SymbolId>,
    out_calls: Set<SymbolId>,
    out_free: Set<SymbolId>
  ): Error | null => {
    switch (expr.kind) {
      case 'literal':
        return null

      case 'symbol-ref':
        if (!bound_locals.has(expr.id)) {
          out_free.add(expr.id)
        }

        return null

      case 'member': {
        const err = walk_expr(expr.object, bound_locals, out_calls, out_free)

        if (err) {
          return err
        }

        if (expr.computed && typeof expr.property !== 'string') {
          return walk_expr(expr.property, bound_locals, out_calls, out_free)
        }

        return null
      }

      case 'call': {
        // Если $patch вызвали внутри стрелочного обработчика (например, onclick={() => $patch($self, user.name = 'A')})
        if (expr.callee.kind === 'symbol-ref') {
          const callee_info = symbols.get(expr.callee.id)

          if (callee_info.name === '$patch' && callee_info.kind === 'external' && expr.args.length === 2) {
            const [ctx_arg, mut_arg] = expr.args

            if (ctx_arg.kind === 'symbol-ref') {
              const mask = register_patch_mutation(ctx_arg.id, mut_arg)

              if (mask instanceof Error) {
                return mask
              }
            }
          } else if (callee_info.kind === 'function') {
            out_calls.add(expr.callee.id)
          }
        }

        const callee_err = walk_expr(expr.callee, bound_locals, out_calls, out_free)

        if (callee_err) {
          return callee_err
        }

        for (const arg of expr.args) {
          const arg_err = walk_expr(arg, bound_locals, out_calls, out_free)

          if (arg_err) {
            return arg_err
          }
        }

        return null
      }

      case 'binary':
      case 'assign': {
        const left_err = walk_expr(expr.left, bound_locals, out_calls, out_free)

        if (left_err) {
          return left_err
        }

        return walk_expr(expr.right, bound_locals, out_calls, out_free)
      }

      case 'unary':
      case 'update':
        return walk_expr(expr.argument, bound_locals, out_calls, out_free)

      case 'conditional': {
        const t_err = walk_expr(expr.test, bound_locals, out_calls, out_free)

        if (t_err) {
          return t_err
        }

        const c_err = walk_expr(expr.consequent, bound_locals, out_calls, out_free)

        if (c_err) {
          return c_err
        }

        return walk_expr(expr.alternate, bound_locals, out_calls, out_free)
      }

      case 'array':
        for (const el of expr.elements) {
          const err = walk_expr(el, bound_locals, out_calls, out_free)

          if (err) {
            return err
          }
        }

        return null

      case 'object':
        for (const prop of expr.props) {
          const err = walk_expr(prop.value, bound_locals, out_calls, out_free)

          if (err) {
            return err
          }
        }

        return null

      case 'arrow-fn': {
        const inner_bound = new Set(bound_locals)

        for (const p of expr.params) {
          inner_bound.add(p)
        }

        if (Array.isArray(expr.body)) {
          return walk_hir_list(expr.body, inner_bound, out_calls, out_free)
        }

        return walk_expr(expr.body as ExpressionIR, inner_bound, out_calls, out_free)
      }

      case 'jsx-expr':
        return walk_hir_list(expr.body, bound_locals, out_calls, out_free)

      case 'reactive-expr': {
        const inner_bound = new Set(bound_locals)

        inner_bound.add(expr.self)

        return walk_hir_list(expr.body, inner_bound, out_calls, out_free)
      }

      case 'raw-js':
        for (const dep of expr.deps) {
          if (!bound_locals.has(dep)) {
            out_free.add(dep)
          }
        }

        return null
    }
  }

  // Рекурсивный обход SurfaceHIR
  const walk_hir_list = (
    nodes: readonly SurfaceHIR[],
    bound_locals: ReadonlySet<SymbolId>,
    out_calls: Set<SymbolId>,
    out_free: Set<SymbolId>
  ): Error | null => {
    for (const node of nodes) {
      switch (node.kind) {
        case 'element':
          for (const attr of node.attributes) {
            const err = walk_expr(attr.value, bound_locals, out_calls, out_free)

            if (err) {
              return err
            }
          }

          const children_err = walk_hir_list(node.children, bound_locals, out_calls, out_free)

          if (children_err) {
            return children_err
          }

          break

        case 'text': {
          const err = walk_expr(node.expression, bound_locals, out_calls, out_free)

          if (err) {
            return err
          }

          break
        }

        case 'if':
          for (const branch of node.branches) {
            if (branch.test !== null) {
              const t_err = walk_expr(branch.test, bound_locals, out_calls, out_free)

              if (t_err) {
                return t_err
              }
            }

            const b_err = walk_hir_list(branch.body, bound_locals, out_calls, out_free)

            if (b_err) {
              return b_err
            }
          }

          break

        case 'for': {
          const col_err = walk_expr(node.collection, bound_locals, out_calls, out_free)

          if (col_err) {
            return col_err
          }

          const loop_bound = new Set(bound_locals)

          loop_bound.add(node.item)
          loop_bound.add(node.index)

          const body_err = walk_hir_list(node.body, loop_bound, out_calls, out_free)

          if (body_err) {
            return body_err
          }

          break
        }

        case 'mount': {
          const err = walk_expr(node.it, bound_locals, out_calls, out_free)

          if (err) {
            return err
          }

          break
        }

        case 'target': {
          const err = walk_hir_list(node.body, bound_locals, out_calls, out_free)

          if (err) {
            return err
          }

          break
        }

        case 'reactive-scope': {
          const scope_bound = new Set(bound_locals)

          scope_bound.add(node.self)

          const err = walk_hir_list(node.body, scope_bound, out_calls, out_free)

          if (err) {
            return err
          }

          break
        }

        case 'call-node': {
          out_calls.add(node.callee)

          if (!bound_locals.has(node.callee)) {
            out_free.add(node.callee)
          }

          for (const arg of node.args) {
            const err = walk_expr(arg, bound_locals, out_calls, out_free)

            if (err) {
              return err
            }
          }

          break
        }

        case 'patch': {
          const mask = register_patch_mutation(node.target_ctx, node.expression)

          if (mask instanceof Error) {
            return mask
          }

          patch_masks.set(node.id, mask)

          const err = walk_expr(node.expression, bound_locals, out_calls, out_free)

          if (err) {
            return err
          }

          break
        }
      }
    }

    return null
  }

  // 1. Анализируем все функции и компоненты во всех модулях
  const all_functions: SymbolId[] = []

  for (const mod of modules.values()) {
    for (const sym_id of mod.top_level_symbols.values()) {
      const info = symbols.get(sym_id)

      if (!info.functional) {
        continue
      }

      all_functions.push(sym_id)

      const calls = new Set<SymbolId>()
      const free = new Set<SymbolId>()
      const bound = new Set<SymbolId>([...info.functional.params, ...info.functional.locals])

      const err = walk_hir_list(info.functional.body, bound, calls, free)

      if (err) {
        return err
      }

      call_graph.set(sym_id, calls)
      free_vars.set(sym_id, free)
    }

    if (mod.global_scope_node) {
      const dummy_calls = new Set<SymbolId>()
      const dummy_free = new Set<SymbolId>()

      const err = walk_hir_list([mod.global_scope_node], new Set(), dummy_calls, dummy_free)

      if (err) {
        return err
      }
    }

    for (const ls of parsed.local_scopes) {
      const dummy_calls = new Set<SymbolId>()
      const dummy_free = new Set<SymbolId>()
      const err = walk_hir_list(ls.body, new Set([ls.self]), dummy_calls, dummy_free)

      if (err) {
        return err
      }
    }
  }

  // 2. Поиск прямой и непрямой рекурсии (циклов в call_graph)
  const is_recursive = find_recursive_functions(all_functions, call_graph)

  // 3. Определение hoistable-функций (не зависят от пропсов и локальных переменных компонентов)
  const is_hoistable = new Set<SymbolId>()

  for (const fn_id of all_functions) {
    if (is_recursive.has(fn_id)) {
      continue
    }

    const free = free_vars.get(fn_id)!

    let depends_on_component_locals = false

    for (const dep_id of free) {
      const dep_info = symbols.get(dep_id)

      if (
        dep_info.kind !== 'external' &&
        dep_info.kind !== 'module' &&
        dep_info.kind !== 'function'
      ) {
        depends_on_component_locals = true
        break
      }
    }

    if (!depends_on_component_locals) {
      is_hoistable.add(fn_id)
    }
  }

  return {
    call_graph,
    is_recursive,
    is_hoistable,
    free_vars,
    path_tries,
    patch_masks,
  }
}

/**
 * Извлекает точные пути AccessPath из мутирующих выражений (assign / update).
 * Например: user.profile.name = 'Ivan' -> [[SymbolId(user), 'profile', 'name']]
 */
function extract_mutated_paths(expr: ExpressionIR): AccessPath[] {
  if (expr.kind === 'assign') {
    const path = extract_access_path(expr.left)
    return path ? [path] : []
  }

  if (expr.kind === 'update') {
    const path = extract_access_path(expr.argument)
    return path ? [path] : []
  }

  if (expr.kind === 'call') {
    const path = extract_access_path(expr.callee)
    // Для items.attach(data) берем корневой объект items (без имени метода 'attach')

    if (path && path.length > 1) {
      return [[path[0]]]
    }

    return path ? [path] : []
  }

  return []
}

function find_recursive_functions(nodes: readonly SymbolId[], graph: ReadonlyMap<SymbolId, ReadonlySet<SymbolId>>): Set<SymbolId> {
  const recursive = new Set<SymbolId>()

  for (const start of nodes) {
    const visited = new Set<SymbolId>()
    const stack = Array.from(graph.get(start) ?? [])

    while (stack.length > 0) {
      const cur = stack.pop()!

      if (cur === start) {
        recursive.add(start)
        break
      }

      if (visited.has(cur)) {
        continue
      }

      visited.add(cur)

      const next_edges = graph.get(cur)

      if (next_edges) {
        for (const next of next_edges) {
          stack.push(next)
        }
      }
    }
  }

  return recursive
}
