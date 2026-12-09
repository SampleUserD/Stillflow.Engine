import { ComponentBlueprint, Phase0200Context, Phase0201Context } from "@/stillflow-new-compiler/00-00-shared"

import { analyze_tree } from "@/stillflow-new-compiler/02-01-analysis/passes/pass.analyze-tree"
import { analyze_call_graph } from "@/stillflow-new-compiler/02-01-analysis/passes/pass.call-graph"
import { analyze_dependencies } from "@/stillflow-new-compiler/02-01-analysis/passes/pass.dependency-analysis"

export function analyze(context: Phase0200Context, entry_component: string): Phase0201Context {
  const blueprints = new Map<string, ComponentBlueprint>()

  for (const [name, root] of context.components) {
    blueprints.set(name, { name, root })
  }

  const roots = Array.from(blueprints.values(), blueprint => blueprint.root)

  const new_context: Phase0201Context = { ...context, blueprints } as unknown as Phase0201Context

  return analyze_tree(
    analyze_dependencies(
      roots,
      analyze_call_graph(
        new_context,
        entry_component
      )
    )
  )
}