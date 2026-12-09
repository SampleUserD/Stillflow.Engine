import { types } from '@babel/core'

import { Attribute, HIRNode, Phase01Context, Step, guard, iterate, pipe } from "@/stillflow-new-compiler/00-00-shared"
import { getname } from '@/stillflow-new-compiler/01-00-conversion/get-name'

const named_attribute_pass: Step<types.JSXAttribute | types.JSXSpreadAttribute, Attribute, Phase01Context> = pipe(
  guard(types.isJSXAttribute),
  (attribute, context) => {
    const name = getname(attribute.name)

    if (!attribute.value) {
      return { kind: 'boolean', name }
    }

    const value = context.visit_single(attribute.value, context)

    if (Array.isArray(value)) {
      return null
    }

    return {
      kind: 'named',
      name,
      value: value
    }
  }
)

export const convert_attributes = iterate(named_attribute_pass)