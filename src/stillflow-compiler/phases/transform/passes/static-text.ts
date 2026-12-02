import { types } from "@babel/core"

import { babel_guard, sequence } from "@/stillflow-compiler/combinators"
import { clean_jsx_text } from "@/stillflow-compiler/phases/transform/utils/clean-jsx-text"

import { ConversionStep } from "@/stillflow-compiler/phases/transform/types"

export const static_text_pass: ConversionStep = sequence(
  babel_guard(types.isJSXText),
  (node, context) => {
    const value = clean_jsx_text(node.value)

    if (value) {
      return {
        kind: 'StaticText',
        id: context.next_id(),
        value
      }
    }

    return null
  }
)