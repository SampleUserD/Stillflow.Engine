import { types } from '@babel/core'

import { HIRNode, Phase01Context, Step, choice, guard, pipe } from '@/stillflow-new-compiler/00-00-shared'
import { clean_jsx_text } from '@/stillflow-new-compiler/01-00-conversion/clean-text'

const convert_string_literal: Step<types.Node, HIRNode | HIRNode[], Phase01Context> = pipe(
  guard(types.isStringLiteral),
  (node, context) => {
    return {
      id: context.ids.next(),
      kind: 'text',
      text: node.value
    }
  }
)

const convert_jsx_text: Step<types.Node, HIRNode | HIRNode[], Phase01Context> = pipe(
  guard(types.isJSXText),
  (node, context) => {
    const value = clean_jsx_text(node.value)

    if (!value) {
      return null
    }

    return {
      id: context.ids.next(),
      kind: 'text',
      text: value
    }
  }
)

export const convert_text = choice(convert_string_literal, convert_jsx_text)