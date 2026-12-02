import { types } from "@babel/core"

import { babel_guard, sequence } from "@/stillflow-compiler/combinators"
import { extract_references_from_expression } from "@/stillflow-compiler/phases/transform/utils/extract-refs"

import { ConversionStep } from "@/stillflow-compiler/phases/transform/types"
import { unwrap } from "@/stillflow-compiler/phases/transform/utils/unwrap"

export const dynamic_expression_pass: ConversionStep = sequence(
  babel_guard(types.isJSXExpressionContainer),
  (node, context) => {
    if (types.isJSXEmptyExpression(node.expression)) {
      return null
    }

    const expression = unwrap(node.expression)

    if (types.isJSXElement(expression) || types.isJSXFragment(expression)) {
      return context.visit_single(expression)
    }

    const refs = extract_references_from_expression(expression)
    const code = context.serialize(expression)

    const has_nested_jsx = types.isConditionalExpression(expression) || types.isLogicalExpression(expression)

    if (!has_nested_jsx) {
      return {
        id: context.next_id(),
        kind: 'DynamicText',
        value: {
          id: context.next_id(),
          kind: 'Expression',
          code,
          refs
        }
      }
    }

    return {
      id: context.next_id(),
      kind: 'Expression',
      code,
      refs
    }
  }
)