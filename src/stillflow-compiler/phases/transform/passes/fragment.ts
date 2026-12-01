import { types } from "@babel/core"

import { ConversionStep } from "@/stillflow-compiler/phases/transform/types"
import { babel_guard, sequence } from "@/stillflow-compiler/combinators"

export const fragment_pass: ConversionStep = sequence(
  babel_guard(types.isJSXFragment),
  (node, context) => {
    return context.visit_many(node.children)
  }
)