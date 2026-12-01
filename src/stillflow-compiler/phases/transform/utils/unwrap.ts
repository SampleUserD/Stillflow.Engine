import { types } from "@babel/core"

export function unwrap(node: types.Expression): types.Expression {
  while (types.isTSAsExpression(node) || types.isTSSatisfiesExpression(node) || types.isTSTypeAssertion(node) || types.isTSNonNullExpression(node)) {
    node = node.expression
  }

  return node
}