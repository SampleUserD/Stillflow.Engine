import type { AnnotatedNode } from "@/stillflow-compiler/phases/desugaring"

import { iterate, sequence } from "@/stillflow-compiler/combinators"
import { merge_adjacent_text_pass } from "@/stillflow-compiler/phases/normalize/passes/merge-text"
import { compute_clone_verdict_pass } from "@/stillflow-compiler/phases/normalize/passes/compute-verdicts"

const normalize_many = sequence(
  merge_adjacent_text_pass,
  iterate<AnnotatedNode, AnnotatedNode, unknown>(child => normalize_tree(child))
)

export function normalize_tree(node: AnnotatedNode): AnnotatedNode {
  const normalized_children = normalize_many(node.children, {}) || []

  const normalized_branches = node.desugar_meta.branches?.map(branch => {
    return {
      ...branch,
      children: normalize_many(branch.children, {}) || []
    }
  })

  const with_normalized_children: AnnotatedNode = {
    ...node,
    children: normalized_children,
    desugar_meta: {
      ...node.desugar_meta,
      branches: normalized_branches
    }
  }

  return compute_clone_verdict_pass(with_normalized_children) || with_normalized_children
}