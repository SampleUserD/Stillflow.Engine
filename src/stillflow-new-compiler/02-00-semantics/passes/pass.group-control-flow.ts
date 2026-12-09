import { group_adjacent, guard, pipe, Step, HIRNode, NodeId, Semantics, Phase0200Context, ElementNode, Attribute, RawExpressionNode } from "@/stillflow-new-compiler/00-00-shared"
import { is_element, is_branch_head, is_branch_tail, classify } from "@/stillflow-new-compiler/02-00-semantics/passes/pass.classify-control-flow"

const extract_condition = (node: ElementNode): { readonly kind: 'named', readonly name: string, readonly value: RawExpressionNode } | null => {
  const result = node.attributes.find(attribute => attribute.name === 'condition' || attribute.name === 'when') || null

  if (result === null) {
    return null
  }

  if (result.kind === 'boolean') {
    return null
  }

  if (result.value.kind === 'expression') {
    return result as { readonly kind: 'named', readonly name: string, readonly value: RawExpressionNode }
  }

  return null
}

const is_if_tag = (node: HIRNode): node is ElementNode => is_element(node) && is_branch_head(node)
const is_branch_continuation = (node: HIRNode): node is ElementNode => is_element(node) && is_branch_tail(node)

const group_control_flow: Step<readonly HIRNode[], HIRNode[], Phase0200Context> = group_adjacent({
  starts: is_if_tag,
  continues(chain, next) {
    if (!is_branch_continuation(next)) {
      return false
    }

    const last_branch = chain[chain.length - 1] as ElementNode

    if (last_branch.tag === 'else') {
      throw new Error(`[02-00-semantics] Unexpected <${next.tag}> after <else>`)
    }

    return true
  },
  build(chain, ctx) {
    const [head, ...tails] = chain as ElementNode[]

    ctx.semantics.set(head.id, {
      kind: 'branch-head',
      condition: extract_condition(head),
      tail: tails
    })

    for (const tail of tails) {
      ctx.semantics.set(tail.id, {
        kind: 'branch-tail',
        condition: extract_condition(tail)
      })
    }

    return head
  }
})

const validate_no_orphan_branches: Step<readonly HIRNode[], HIRNode[], Phase0200Context> = nodes => {
  for (const node of nodes) {
    if (is_branch_continuation(node)) {
      throw new Error(`[02-00-semantics] Orphan <${node.tag}> without preceeding <if>`)
    }
  }

  return nodes as HIRNode[]
}

export const process_children_flow = pipe(
  group_control_flow,
  validate_no_orphan_branches
)