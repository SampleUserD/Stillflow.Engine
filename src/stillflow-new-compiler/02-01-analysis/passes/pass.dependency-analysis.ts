import { BitmaskTrie, DIRTY_ALL, ElementNode, HIRNode, NodeId, Phase0201Context, RawExpressionNode } from "@/stillflow-new-compiler/00-00-shared"
import { extract_references_from_expression } from "@/stillflow-new-compiler/02-01-analysis/extract-refs"

function collect_expressions(root: HIRNode, context: Phase0201Context, out: RawExpressionNode[]): void {
  if (root.kind === 'expression') {
    out.push(root)

    return
  }

  if (root.kind !== 'element') {
    return
  }

  const semantics = context.semantics.get(root.id)

  if (semantics !== undefined) {
    switch (semantics.kind) {
      case 'native-element':
        for (const expression of Object.values(semantics.dynamics)) {
          if (expression.kind === 'expression') {
            out.push(expression)
          }
        }

        break
      case 'for-loop':
        out.push(semantics.select_attribute.value)

        break
      case 'branch-head':
      case 'branch-tail':
        if (semantics.condition !== null) {
          out.push(semantics.condition.value)
        }

        break
      case 'let-scope':
        for (const expression of Object.values(semantics.variables)) {
          if (expression.kind === 'expression') {
            out.push(expression)
          } else if (expression.kind === 'element') {
            collect_expressions(expression, context, out)
          }
        }

        break
      case 'component-call':
        for (const attribute of Object.values(semantics.attributes)) {
          if (attribute.kind !== 'boolean') {
            if (attribute.value.kind === 'expression') {
              out.push(attribute.value)
            } else if (attribute.value.kind === 'element') {
              collect_expressions(attribute.value, context, out)
            }
          }
        }

        break
    }
  }

  const element = root as ElementNode

  for (const child of element.children) {
    collect_expressions(child, context, out)
  }
}

export function analyze_dependencies(roots: readonly HIRNode[], context: Phase0201Context, local_variables?: ReadonlyMap<NodeId, ReadonlySet<string>>): Phase0201Context {
  const trie = new BitmaskTrie()
  const expression_masks = new Map<NodeId, number>()

  const expressions: RawExpressionNode[] = []

  for (const root of roots) {
    collect_expressions(root, context, expressions)
  }

  for (const expression_node of expressions) {
    const expression = expression_node.expression
    const refs = extract_references_from_expression(expression)

    const locals = local_variables?.get(expression_node.id)

    let combined_mask = 0

    for (const ref of refs) {
      const path = ref.split('.')
      const root_identifier = path[0]

      if (root_identifier === '$it' || root_identifier === '$index' || locals?.has(root_identifier)) {
        continue
      }

      const bit = trie.register(path)

      if (bit === DIRTY_ALL) {
        combined_mask = DIRTY_ALL
        continue
      }

      combined_mask |= bit
    }

    expression_masks.set(expression_node.id, combined_mask)
  }

  return {
    ...context,
    bitmask_trie: trie,
    dependency_graph: {
      trie,
      expression_masks
    }
  }
}