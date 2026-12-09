import * as types from '@babel/types';

const IGNORED_GLOBALS = new Set([
  'Math', 'JSON', 'Date',
  'Number', 'String', 'Boolean',
  'Array', 'Object', 'console',
  'undefined', 'null', 'true', 'false'
])

export function extract_references_from_expression(expression: types.Expression): readonly string[] {
  const references = new Set<string>()

  const walk = (node: types.Node | null | undefined) => {
    if (!node) {
      return
    }

    if (types.isMemberExpression(node) && node.computed === false) {
      const chain = read_member_chain(node)

      if (chain) {
        references.add(chain)

        return
      }
    }

    if (types.isIdentifier(node)) {
      if (IGNORED_GLOBALS.has(node.name) === false) {
        references.add(node.name)
      }

      return
    }

    const keys = types.VISITOR_KEYS[node.type] || []

    for (const key of keys) {
      if (types.isMemberExpression(node) && key === 'property' && node.computed === false) {
        continue
      }

      if (types.isObjectProperty(node) && key === 'key' && node.computed === false) {
        continue
      }

      const any_node = node as any
      const child = any_node[key]

      if (Array.isArray(child)) {
        for (const item of child) {
          walk(item)
        }
      } else if (child && typeof child === 'object' && typeof child.type === 'string') {
        walk(child)
      }
    }
  }

  walk(expression)

  return Array.from(references)
}

function read_member_chain(node: types.MemberExpression): string | null {
  const parts: string[] = [];

  let current: types.Expression = node;

  while (types.isMemberExpression(current) && current.computed === false && types.isIdentifier(current.property)) {
    parts.unshift(current.property.name)

    if (types.isSuper(current.object)) {
      continue
    }

    current = current.object
  }

  if (types.isIdentifier(current) && IGNORED_GLOBALS.has(current.name) === false) {
    parts.unshift(current.name)

    return parts.join('.')
  }

  return null
}

