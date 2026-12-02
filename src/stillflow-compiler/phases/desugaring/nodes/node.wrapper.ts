import type { AnnotatedNode } from "@/stillflow-compiler/phases/desugaring/nodes/node.annotation"
import type { NodeId, Nodes } from "@/stillflow-compiler/phases/transform"

export function wrap_stillflow_node(node: Nodes, parent_id: NodeId | null = null): AnnotatedNode {
  const is_expression = node.kind === 'Expression'
  const children = node.kind === 'Element' || node.kind === 'Component' ? node.children.map(child => wrap_stillflow_node(child, node.id)) : []

  const raw_attributes = node.kind === 'Element' ? node.attributes : node.kind === 'Component' ? node.props : []

  return {
    node,
    verdicts: {
      kind: node.kind,
      is_static_subtree: false,
      can_clone_template: false,
      has_dynamic_bindings: is_expression,
      is_delegated_event: false,
      is_inside_loop: false
    },
    desugar_meta: {
      parent_id,
      declarations: [],
      substitutions: {},
      events: [],
      clean_attributes: raw_attributes
    },
    children
  }
}