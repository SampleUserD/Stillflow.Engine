import { types } from '@babel/core'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { LexicalScope } from '../scope'
import type { ParseContext } from '../context'
import { lower_jsx_attr_value } from './attribute'

export function parse_mount_tag(node: types.JSXElement, scope: LexicalScope, ctx: ParseContext): Extract<SurfaceHIR, { kind: 'mount' }> | Error {
  if (node.children.length > 0) {
    return new Error('"<mount>" tag must be self-closing and cannot have children')
  }

  let it_attr: types.JSXAttribute | null = null

  for (const attr of node.openingElement.attributes) {
    if (!types.isJSXAttribute(attr) || !types.isJSXIdentifier(attr.name)) {
      return new Error('"<mount>" supports only named attributes')
    }

    if (attr.name.name === 'it') {
      it_attr = attr
    } else {
      return new Error(`Unexpected attribute "${attr.name.name}" on "<mount>" tag`)
    }
  }

  if (it_attr === null) {
    return new Error('"<mount>" tag requires an "it" attribute')
  }

  const it = lower_jsx_attr_value(it_attr, scope, ctx)

  if (it instanceof Error) {
    return it
  }

  return {
    id: ctx.alloc_node_id(),
    kind: 'mount',
    it,
  }
}
