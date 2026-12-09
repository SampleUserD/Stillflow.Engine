import { types } from "@babel/core"

export function getname(name: types.JSXNamespacedName | types.JSXIdentifier | types.JSXMemberExpression): string {
  if (types.isJSXNamespacedName(name)) {
    return `${name.namespace.name}:${name.name.name}`
  }

  if (types.isJSXIdentifier(name)) {
    return `${name.name}`
  }

  if (types.isJSXMemberExpression(name)) {
    return `${getname(name.object)}.${name.property.name}`
  }
}