import type { CollectStep } from '../types';

export const guard_component_recursion_pass: CollectStep = (wrapper, ctx) => {
  if (wrapper.annotated.verdicts.kind !== 'Component' || wrapper.annotated.node.kind !== 'Component') {
    return {
      ...wrapper,
      collected_meta: {
        ...wrapper.collected_meta,
        ancestor_components: ctx.ancestor_components,
        is_recursive_component: false,
      }
    }
  }

  const comp_name = wrapper.annotated.node.name
  const is_recursive = ctx.ancestor_components.includes(comp_name)

  return {
    ...wrapper,
    collected_meta: {
      ...wrapper.collected_meta,
      ancestor_components: ctx.ancestor_components,
      is_recursive_component: is_recursive,
    }
  }
}
