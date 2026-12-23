import { types } from '@babel/core'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { LexicalScope } from '../scope'
import type { ParseContext } from '../context'
import { lower_jsx_attr_value } from './attribute'

export function parse_let_tag(
  node: types.JSXElement,
  scope: LexicalScope,
  ctx: ParseContext,
  lower_children: (
    children: readonly types.JSXElement['children'][number][],
    scope: LexicalScope
  ) => SurfaceHIR[] | Error
): SurfaceHIR[] | Error {
  // Создаём локальный скоуп для тела <let>...</let> (не является границей функции)
  const let_scope = scope.child({ is_boundary: false })

  for (const attr of node.openingElement.attributes) {
    if (!types.isJSXAttribute(attr) || !types.isJSXIdentifier(attr.name)) {
      return new Error('"<let>" supports only named JSX attributes')
    }

    const initializer = lower_jsx_attr_value(attr, let_scope, ctx)

    if (initializer instanceof Error) {
      return initializer
    }

    let_scope.declare(attr.name.name, 'macro_let', { initializer })
  }

  const children = lower_children(node.children, let_scope)

  if (children instanceof Error) {
    return children
  }

  // Поднимаем захваты, если внутри детей читались переменные из родительских скоупов
  scope.absorb_captures_from(let_scope)

  return children
}
