import { HIRNode, Phase0200Context, SemanticScope, pipe, iterate, Phase01Context } from "@/stillflow-new-compiler/00-00-shared"
import { process_children_flow } from "@/stillflow-new-compiler/02-00-semantics/passes/pass.group-control-flow"
import { classify } from "@/stillflow-new-compiler/02-00-semantics/passes/pass.classify-control-flow"

export function process_semantics(previous_context: Phase01Context, root: HIRNode, scope: SemanticScope): Phase0200Context {
  const context: Phase0200Context = {
    ...previous_context,
    scope,
    active_lexical_scope: previous_context.lexical_scope,
    scopes: new Map(),
    semantics: new Map(),
    visit_single: classify,
    visit_many: pipe(iterate(classify), process_children_flow)
  }

  classify(root, context)

  return context
}