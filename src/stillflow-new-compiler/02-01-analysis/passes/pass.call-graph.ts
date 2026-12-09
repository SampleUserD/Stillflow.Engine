import { CallEdge, ElementNode, HIRNode, NodeId, Phase0201Context, Step } from "@/stillflow-new-compiler/00-00-shared"

const enum VisitState {
  Unvisited,
  Visiting,
  Visited
}

const collect_blueprint_edges: Step<HIRNode, CallEdge[], Phase0201Context> = (node, context) => {
  const edges: CallEdge[] = []

  const visit = (node: HIRNode): void => {
    if (node.kind !== 'element') {
      return
    }

    const semantics = context.semantics.get(node.id)

    if (semantics?.kind === 'component-call') {
      edges.push({ call_node_id: node.id, target_name: semantics.name })
    }

    const element = node as ElementNode

    for (const child of element.children) {
      visit(child)
    }
  }

  visit(node)

  return edges
}

export function analyze_call_graph(context: Phase0201Context, entry_component: string): Phase0201Context {
  const adjacency = new Map<string, readonly CallEdge[]>()

  for (const [name, blueprint] of context.blueprints) {
    adjacency.set(name, collect_blueprint_edges(blueprint.root, context))
  }

  const state = new Map<string, VisitState>()
  const recursive_calls = new Set<NodeId>()
  const subroutine_targets = new Set<string>()
  const evaluation_order: string[] = []

  const dfs = (name: string) => {
    const current_state = state.get(name) || VisitState.Unvisited

    if (current_state !== VisitState.Unvisited) {
      return
    }

    state.set(name, VisitState.Visiting)

    const edges = adjacency.get(name) || []

    for (const edge of edges) {
      const { call_node_id, target_name } = edge

      if (!context.blueprints.has(target_name)) {
        throw new Error(`[02-01-analysis] Unknown component <${target_name} /> called inside <${name}>`)
      }

      const target_state = state.get(target_name) || VisitState.Unvisited

      if (target_state == VisitState.Visiting) {
        recursive_calls.add(call_node_id)
        subroutine_targets.add(target_name)
      } else if (target_state === VisitState.Unvisited) {
        dfs(target_name)
      }
    }

    state.set(name, VisitState.Visited)

    evaluation_order.push(name)
  }

  dfs(entry_component)

  for (const name of context.blueprints.keys()) {
    const current_state = state.get(name) || VisitState.Unvisited

    if (current_state === VisitState.Unvisited) {
      dfs(name)
    }
  }

  return {
    ...context,
    call_graph: {
      recursive_calls,
      subroutine_targets,
      evaluation_order
    }
  }
}