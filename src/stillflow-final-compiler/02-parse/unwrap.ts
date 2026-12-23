import { traverse, types } from "@babel/core"

const isTSWrapper = (node: types.Node): node is
  | types.TSAsExpression
  | types.TSSatisfiesExpression
  | types.TSTypeAssertion
  | types.TSNonNullExpression
  | types.TSInstantiationExpression =>
  types.isTSAsExpression(node) ||
  types.isTSSatisfiesExpression(node) ||
  types.isTSTypeAssertion(node) ||
  types.isTSNonNullExpression(node) ||
  types.isTSInstantiationExpression(node)

const isTSDeclaration = (statement: types.Statement) =>
  types.isTSTypeAliasDeclaration(statement) ||
  types.isTSInterfaceDeclaration(statement) ||
  types.isTSEnumDeclaration(statement) ||
  types.isTSModuleDeclaration(statement) ||
  ("declare" in statement && Boolean(statement.declare))

export function unwrap(node: types.Node): typeof node {
  while (isTSWrapper(node)) {
    node = node.expression
  }

  traverse.cheap(node, inner_node => {
    if (types.isFunction(inner_node)) {
      inner_node.returnType = null
      inner_node.typeParameters = null

      for (const parameter of inner_node.params) {
        if ('typeAnnotation' in parameter) {
          parameter.typeAnnotation = null
        }
      }
    }

    if ('typeAnnotation' in inner_node && inner_node.typeAnnotation) {
      inner_node.typeAnnotation = null
    }

    if ('typeParameters' in inner_node && inner_node.typeParameters) {
      inner_node.typeParameters = null
    }

    if ('typeArguments' in inner_node && inner_node.typeArguments) {
      inner_node.typeArguments = null
    }

    if (types.isBlockStatement(inner_node)) {
      inner_node.body = inner_node.body.filter(statement => !isTSDeclaration(statement))
    }

    for (const key of types.VISITOR_KEYS[inner_node.type] || []) {
      const child = (inner_node as any)[key]

      if (Array.isArray(child)) {
        for (let index = 0; index < child.length; index++) {
          while (child[index] && isTSWrapper(child[index])) {
            child[index] = child[index].expression
          }
        }
      } else if (child && isTSWrapper(child)) {
        let current = child.expression

        while (isTSWrapper(current)) {
          current = current.expression
        }

        (inner_node as any)[key] = current
      }
    }
  })

  return node
}