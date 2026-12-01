import * as types from "@babel/types"

import type { ConversionContext } from "@/stillflow-compiler/phases/transform/types"
import type { Attributes } from "@/stillflow-compiler/phases/transform/nodes"

import { babel_guard, choice, iterate, sequence, Step } from "@/stillflow-compiler/combinators"
import { extract_references_from_expression } from "@/stillflow-compiler/phases/transform/utils/extract-refs"
import { getname } from "@/stillflow-compiler/phases/transform/utils/jsx-names"
import { unwrap } from "@/stillflow-compiler/phases/transform/utils/unwrap"

type JSXAttributeUnion = types.JSXAttribute | types.JSXSpreadAttribute

const spread_attribute_pass: Step<JSXAttributeUnion, Attributes, ConversionContext> = sequence(
  babel_guard(types.isJSXSpreadAttribute),
  (attribute, context) => {
    return {
      type: 'spread' as const,
      code: context.serialize(unwrap(attribute.argument)),
      refs: extract_references_from_expression(unwrap(attribute.argument))
    }
  }
)

const name_attribute_pass: Step<JSXAttributeUnion, Attributes, ConversionContext> = sequence(
  babel_guard(types.isJSXAttribute),
  (attribute, context) => {
    const name = getname(attribute.name)

    if (!attribute.value) {
      return {
        type: 'boolean',
        name,
        value: 'true'
      }
    }

    if (types.isStringLiteral(attribute.value)) {
      return {
        type: 'static',
        name,
        value: attribute.value.value
      }
    }

    if (types.isJSXExpressionContainer(attribute.value) && !types.isJSXEmptyExpression(attribute.value.expression)) {
      const expression = unwrap(attribute.value.expression)

      return {
        type: 'expression',
        name,
        code: context.serialize(expression),
        refs: extract_references_from_expression(expression)
      }
    }

    return null
  }
)

export const convert_attributes_pass = iterate(
  choice(
    spread_attribute_pass,
    name_attribute_pass
  )
)