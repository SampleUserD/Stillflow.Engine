import type { DesugarStep } from '@/stillflow-compiler/phases/desugaring/nodes/index'

export const desugar_children_pass: DesugarStep = (wrapper, ctx) => ({
  ...wrapper,
  children: ctx.desugar_many(wrapper.children)
})
