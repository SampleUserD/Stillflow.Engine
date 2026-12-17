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

function analyze_expression_in_loop(
  expr: ExpressionNode,
  item_trie: BitmaskTrie,
  global_trie: BitmaskTrie,
  item_masks: Record<string, number>
): number {
  const refs = extract_references_from_expression(expr.expression)
  let mask = 0

  for (const ref of refs) {
    if (ref === '$index') {
      continue
    }

    if (ref.startsWith('$it.')) {
      const field_path = ref.slice(4)
      const segments = field_path.split('.')
      const bit = item_trie.register(segments)

      if (bit === DIRTY_ALL) {
        return DIRTY_ALL
      }

      item_masks[field_path] = (item_masks[field_path] ?? 0) | bit
      mask |= bit
    } else if (ref === '$it') {
      return DIRTY_ALL
    } else {
      const ext_bit = global_trie.get_invalidation_mask(ref.split('.'))

      if (ext_bit === DIRTY_ALL) {
        return DIRTY_ALL
      }

      mask |= ext_bit
    }
  }

  return mask
}

function build_soa_loop_masks(loop: SoALoop, global_trie: BitmaskTrie): SoAMaskAnalysis {
  const item_trie = new BitmaskTrie()
  const item_masks: Record<string, number> = {}
  const expr_masks = new Map<NodeId, number>()

  const visit_body = (nodes: readonly DesugaringNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'dynamic-text') {
        const mask = analyze_expression_in_loop(node.value, item_trie, global_trie, item_masks)
        expr_masks.set(node.value.id, mask)
      } else if (node.kind === 'dynamic-element') {
        for (const attr_expr of Object.values(node.dynamic_attributes)) {
          const mask = analyze_expression_in_loop(attr_expr, item_trie, global_trie, item_masks)
          expr_masks.set(attr_expr.id, mask)
        }
        visit_body(node.children)
      } else if (node.kind === 'static-element') {
        visit_body(node.children)
      } else if (node.kind === 'local-scope' || node.kind === 'hoisting-scope') {
        visit_body(node.body)
      }
    }
  }

  visit_body(loop.body)

  return { item_trie, item_masks, expr_masks }
}

export function run_post_analysis(roots: readonly DesugaringNode[], tables: CompilationTables): CompilationTables {
  const soa_masks = new Map<NodeId, SoAMaskAnalysis>()

  const scan = (nodes: readonly DesugaringNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'soa-loop') {
        soa_masks.set(node.id, build_soa_loop_masks(node, tables.bitmask_trie))
        scan(node.body)
      } else if (
        node.kind === 'static-element' ||
        node.kind === 'dynamic-element'
      ) {
        scan(node.children)
      } else if (
        node.kind === 'aos-loop' ||
        node.kind === 'local-scope' ||
        node.kind === 'hoisting-scope'
      ) {
        scan(node.body)
      } else if (node.kind === 'branch-block') {
        for (const branch of node.branches) {
          scan(branch.body)
        }
      }
    }
  }

  scan(roots)

  // Также проверяем рекурсивные/дешугаризованные компоненты из tables.desugared_components
  for (const comp_root of tables.desugared_components.values()) {
    scan([comp_root])
  }

  return {
    ...tables,
    soa_masks,
  }
}
