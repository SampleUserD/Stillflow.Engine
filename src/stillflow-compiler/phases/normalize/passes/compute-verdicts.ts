import type { AnnotatedNode } from '@/stillflow-compiler/phases/desugaring/nodes'

const STRUCTURAL_KINDS = new Set(['for', 'if'])

export const compute_clone_verdict_pass = (wrapper: AnnotatedNode) => {
  const { kind, has_dynamic_bindings } = wrapper.verdicts

  if (STRUCTURAL_KINDS.has(kind)) {
    return {
      ...wrapper,
      verdicts: {
        ...wrapper.verdicts,
        is_static_subtree: false,
        can_clone_template: false
      }
    }
  }

  if (kind === 'Component') {
    const children_cloneable = wrapper.children.every(child => child.verdicts.can_clone_template)

    return {
      ...wrapper,
      verdicts: {
        ...wrapper.verdicts,
        isStaticSubtree: false,
        canCloneTemplate: children_cloneable,
      },
    }
  }

  const all_children_static = wrapper.children.every(child => child.verdicts.is_static_subtree)
  const all_children_cloneable = wrapper.children.every(child => child.verdicts.can_clone_template)

  return {
    ...wrapper,
    verdicts: {
      ...wrapper.verdicts,
      is_static_subtree: !has_dynamic_bindings && all_children_static,
      can_clone_template: all_children_cloneable,
    }
  }
}