import { types } from '@babel/core'
import { HIRNode, Phase01Context, Step, guard, pipe } from "@/stillflow-new-compiler/00-00-shared"
import { unwrap } from '@/stillflow-new-compiler/00-00-shared/unwrap'

export const convert_expression: Step<types.Node, HIRNode | HIRNode[], Phase01Context> = pipe(
  guard(types.isJSXExpressionContainer),
  (node, context) => {
    if (types.isJSXEmptyExpression(node.expression)) {
      return null
    }

    if (types.isJSXElement(node.expression)) {
      return context.visit_single(node.expression, context)
    }

    return {
      id: context.ids.next(),
      kind: 'expression',
      expression: unwrap(node.expression) as types.Expression
    }
  }
)