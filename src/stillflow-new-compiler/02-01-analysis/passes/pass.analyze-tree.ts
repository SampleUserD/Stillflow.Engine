import { BoundaryMode, DIRTY_ALL, ElementNode, HIRNode, NodeId, NodeVerdict, Phase0201Context, RenderingStrategy, SubtreeReport } from "@/stillflow-new-compiler/00-00-shared"

const STATIC_LEAF_REPORT: SubtreeReport = {
  is_static: true,
  is_cloneable: true,
  has_nested_control_flow: false,
  combined_mask: 0
}

const merge_masks = (a: number, b: number) => a === DIRTY_ALL || b === DIRTY_ALL ? DIRTY_ALL : a | b

export function analyze_tree(context: Phase0201Context): Phase0201Context {
  const verdicts = new Map<NodeId, NodeVerdict>()
  const reports = new Map<string, SubtreeReport>()

  const get_expression_mask = (id: NodeId): number => context.dependency_graph.expression_masks.get(id) || 0

  const synthesize_single = (node: HIRNode, is_sole_child: boolean): SubtreeReport => {
    const boundary: BoundaryMode = is_sole_child ? 'container' : 'anchor'

    if (node.kind === 'text') {
      verdicts.set(node.id, {
        is_static: true,
        is_cloneable: true,
        is_recursive: false,
        dirty_mask: 0,
        strategy: 'SoA',
        boundary
      })

      return STATIC_LEAF_REPORT
    }

    if (node.kind === 'expression') {
      const mask = get_expression_mask(node.id)

      verdicts.set(node.id, {
        is_static: false,
        is_cloneable: true,
        is_recursive: false,
        dirty_mask: mask,
        strategy: 'SoA',
        boundary
      })

      return {
        is_static: false,
        is_cloneable: true,
        has_nested_control_flow: false,
        combined_mask: mask
      }
    }

    const element = node as ElementNode
    const semantics = context.semantics.get(element.id)

    if (semantics?.kind === 'for-loop') {
      const select_mask = get_expression_mask(semantics.select_attribute.value.id)
      const body_report = synthesize_children(element.children)

      const strategy: RenderingStrategy = !body_report.has_nested_control_flow && body_report.is_cloneable ? 'SoA' : 'AoS'

      const total_mask = merge_masks(select_mask, body_report.combined_mask)

      verdicts.set(element.id, {
        is_static: false,
        is_cloneable: false,
        is_recursive: false,
        dirty_mask: total_mask,
        strategy,
        boundary
      })

      return {
        is_static: false,
        is_cloneable: false,
        has_nested_control_flow: true,
        combined_mask: total_mask
      }
    }

    if (semantics?.kind === 'branch-tail') {
      let branch_mask = semantics.condition !== null ? get_expression_mask(semantics.condition.value.id) : 0

      const tail_body = synthesize_children(element.children)

      branch_mask = merge_masks(branch_mask, tail_body.combined_mask)

      verdicts.set(element.id, {
        is_static: false,
        is_cloneable: false,
        is_recursive: false,
        dirty_mask: branch_mask,
        strategy: 'AoS',
        boundary
      })

      return {
        is_static: false,
        is_cloneable: false,
        has_nested_control_flow: true,
        combined_mask: branch_mask
      }
    }

    if (semantics?.kind === 'branch-head') {
      let branch_mask = semantics.condition !== null ? get_expression_mask(semantics.condition.value.id) : 0

      const head_body = synthesize_children(element.children)

      branch_mask = merge_masks(branch_mask, head_body.combined_mask)

      for (const tail of semantics.tail) {
        const tail_report = synthesize_single(tail, false)

        branch_mask = merge_masks(branch_mask, tail_report.combined_mask)
      }

      verdicts.set(element.id, {
        is_static: false,
        is_cloneable: false,
        is_recursive: false,
        dirty_mask: branch_mask,
        strategy: 'AoS',
        boundary
      })

      return {
        is_static: false,
        is_cloneable: false,
        has_nested_control_flow: true,
        combined_mask: branch_mask
      }
    }

    if (semantics?.kind === 'let-scope') {
      let let_mask = 0

      for (const expression of Object.values(semantics.variables)) {
        if (expression.kind === 'expression') {
          let_mask = merge_masks(let_mask, get_expression_mask(expression.id))
        } else if (expression.kind === 'element') {
          const report = synthesize_single(expression, true)

          let_mask = merge_masks(let_mask, report.combined_mask)
        }
      }

      const body_report = synthesize_children(element.children)

      const total_mask = merge_masks(let_mask, body_report.combined_mask)

      verdicts.set(element.id, {
        is_static: false,
        is_cloneable: body_report.is_cloneable,
        is_recursive: false,
        dirty_mask: total_mask,
        strategy: 'AoS',
        boundary
      })

      return {
        is_static: false,
        is_cloneable: body_report.is_cloneable,
        has_nested_control_flow: true,
        combined_mask: total_mask
      }
    }

    if (semantics?.kind === 'component-call') {
      const is_recursive = context.call_graph.recursive_calls.has(element.id)

      let property_mask = 0

      for (const value of Object.values(semantics.attributes)) {
        if (value.kind === 'named') {
          if (value.value.kind === 'expression') {
            property_mask = merge_masks(property_mask, get_expression_mask(value.value.id))
          } else if (value.value.kind === 'element') {
            const report = synthesize_single(value.value, true)

            property_mask = merge_masks(property_mask, report.combined_mask)
          }
        }
      }

      if (is_recursive) {
        verdicts.set(element.id, {
          is_static: false,
          is_cloneable: false,
          is_recursive,
          dirty_mask: property_mask,
          strategy: 'AoS',
          boundary
        })

        return {
          is_static: false,
          is_cloneable: false,
          has_nested_control_flow: true,
          combined_mask: property_mask
        }
      }

      const target_report = reports.get(semantics.name) || STATIC_LEAF_REPORT
      const total_mask = merge_masks(property_mask, target_report.combined_mask)

      verdicts.set(element.id, {
        is_static: target_report.is_static && property_mask === 0,
        is_cloneable: target_report.is_cloneable,
        is_recursive: false,
        dirty_mask: total_mask,
        strategy: target_report.has_nested_control_flow ? 'AoS' : 'SoA',
        boundary
      })

      return {
        is_static: target_report.is_static && property_mask === 0,
        is_cloneable: target_report.is_cloneable,
        has_nested_control_flow: target_report.has_nested_control_flow,
        combined_mask: total_mask
      }
    }

    let own_mask = 0
    let has_dynamic_own_properties = false

    if (semantics?.kind === 'native-element') {
      if (Object.keys(semantics.events).length > 0) {
        has_dynamic_own_properties = true
      }

      for (const dynamic of Object.values(semantics.dynamics)) {
        has_dynamic_own_properties = true

        own_mask = merge_masks(own_mask, get_expression_mask(dynamic.id))
      }
    }

    const children_report = synthesize_children(element.children)
    const is_static = !has_dynamic_own_properties && children_report.is_static
    const is_cloneable = children_report.is_cloneable
    const total_mask = merge_masks(own_mask, children_report.combined_mask)

    verdicts.set(element.id, {
      is_static,
      is_cloneable,
      is_recursive: false,
      dirty_mask: total_mask,
      strategy: children_report.has_nested_control_flow ? 'AoS' : 'SoA',
      boundary
    })

    return {
      is_static,
      is_cloneable,
      has_nested_control_flow: children_report.has_nested_control_flow,
      combined_mask: total_mask
    }
  }

  const synthesize_children = (children: readonly HIRNode[]): SubtreeReport => {
    const active_children: HIRNode[] = []

    for (const child of children) {
      if (context.semantics.get(child.id)?.kind === 'branch-tail') {
        continue
      }

      active_children.push(child)
    }

    const sole = active_children.length === 1
    let is_static = true
    let is_cloneable = true
    let has_nested_control_flow = false
    let combined_mask = 0

    for (const child of active_children) {
      const report = synthesize_single(child, sole)

      if (!report.is_static) {
        is_static = false
      }

      if (!report.is_cloneable) {
        is_cloneable = false
      }

      if (report.has_nested_control_flow) {
        has_nested_control_flow = true
      }

      combined_mask = merge_masks(combined_mask, report.combined_mask)
    }

    return {
      is_static,
      is_cloneable,
      has_nested_control_flow,
      combined_mask
    }
  }

  for (const name of context.call_graph.evaluation_order) {
    const blueprint = context.blueprints.get(name)

    if (blueprint === undefined) {
      continue
    }

    const report = synthesize_single(blueprint.root, true)

    reports.set(name, report)
  }

  return {
    ...context,
    verdicts
  }
}