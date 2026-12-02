import type { AnnotatedNode, DesugarContext, DesugarStep } from "@/stillflow-compiler/phases/desugaring/nodes"

import { choice, iterate, sequence } from "@/stillflow-compiler/combinators"
import { wrap_stillflow_node } from "@/stillflow-compiler/phases/desugaring/nodes/node.wrapper"

import { extract_let_scope_pass } from "@/stillflow-compiler/phases/desugaring/passes/let-scope"
import { group_if_chains_pass } from "@/stillflow-compiler/phases/desugaring/passes/if-chain"
import { desugar_attributes_and_events_pass } from "@/stillflow-compiler/phases/desugaring/passes/events-and-attributes"
import { desugar_for_pass } from "@/stillflow-compiler/phases/desugaring/passes/for-loop"
import { desugar_children_pass } from "@/stillflow-compiler/phases/desugaring/passes/children"

const skip_completed_if: DesugarStep = wrapper => wrapper.verdicts.kind === 'if' ? wrapper : null

const apply_loop_scope_pass: DesugarStep = (wrapper, context) => {
  if (context.current_loop_scope) {
    return {
      ...wrapper,
      verdicts: {
        ...wrapper.verdicts,
        is_inside_loop: true
      },
      desugar_meta: {
        ...wrapper.desugar_meta,
        loop_scope: context.current_loop_scope
      }
    }
  }

  return wrapper
}

const desugar_regular_node: DesugarStep = sequence(
  apply_loop_scope_pass,
  sequence(
    extract_let_scope_pass,
    sequence(
      desugar_attributes_and_events_pass,
      choice(
        desugar_for_pass,
        desugar_children_pass
      )
    )
  )
)

const desugar_single_node: DesugarStep = choice(skip_completed_if, desugar_regular_node)
const desugar_many_nodes = sequence(group_if_chains_pass, iterate(desugar_single_node))

function create_desugar_context(loopScope?: DesugarContext['current_loop_scope']): DesugarContext {
  const context: DesugarContext = {
    current_loop_scope: loopScope,
    with_loop_scope: (nextScope) => create_desugar_context(nextScope),
    desugar_single: (node) => desugar_single_node(node, context),
    desugar_many: (nodes) => desugar_many_nodes(nodes, context) || [],
  }

  return context;
}


export function desugar_tree(root: AnnotatedNode): AnnotatedNode {
  const context: DesugarContext = create_desugar_context()

  return desugar_single_node(root, context) || root
}

export { wrap_stillflow_node }

export type * from './nodes/node.annotation'
export type * from './nodes/index'