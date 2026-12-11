import { types, generate } from '@babel/core'

export function get_function_body(node: types.ArrowFunctionExpression | types.FunctionDeclaration | types.FunctionExpression): types.Statement[] {
  const body = node.body

  if (types.isBlockStatement(body)) {
    return body.body
  }

  return [types.toBlock(body)]
}

export function get_parameters(nodes: types.Node[]): { ids: string[], defaults: Record<string, string> } {
  const params: string[] = []
  const defaults: Record<string, string> = {}

  for (const param of nodes) {
    if (types.isIdentifier(param)) {
      params.push(param.name)
    } else if (types.isAssignmentPattern(param)) {
      if (types.isIdentifier(param.left)) {
        defaults[param.left.name] = generate(param.right).code
      } else {
        throw new Error(`Identifier expected at ${param.loc.filename} ${param.loc.start.line}:${param.loc.start.column}`)
      }
    } else {
      throw new Error(`Identifier or assignment pattern expected at ${param.loc.filename} ${param.loc.start.line}:${param.loc.start.column}`)
    }
  }

  return {
    ids: params,
    defaults
  }
}

export function get_return_argument(node: types.FunctionExpression | types.ArrowFunctionExpression | types.FunctionDeclaration): types.Node {
  const body = get_function_body(node)
  const statement = body.find(statement => types.isReturnStatement(statement)) as types.ReturnStatement

  if (!statement || !statement.argument) {
    if (types.isArrowFunctionExpression(node)) {
      return node.body
    }

    return null
  }

  return statement.argument
}