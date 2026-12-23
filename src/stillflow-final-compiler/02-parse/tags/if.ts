import { types } from '@babel/core'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { LexicalScope } from '../scope'
import type { ParseContext } from '../context'
import { get_jsx_tag_name, lower_jsx_attr_value } from './attribute'

export type LowerChildrenFn = (children: readonly types.JSXElement['children'][number][], scope: LexicalScope) => SurfaceHIR[] | Error

function extract_branch_condition(node: types.JSXElement, tag_name: 'if' | 'elif', scope: LexicalScope, ctx: ParseContext): ExpressionIR | Error {
  let cond_attr: types.JSXAttribute | null = null

  for (const attr of node.openingElement.attributes) {
    if (!types.isJSXAttribute(attr) || !types.isJSXIdentifier(attr.name)) {
      return new Error(`"<${tag_name}>" supports only named attributes`)
    }

    const name = attr.name.name

    if (name === 'when' || name === 'condition') {
      if (cond_attr !== null) {
        return new Error(`"<${tag_name}>" cannot have both "when" and "condition" attributes`)
      }

      cond_attr = attr
    } else {
      return new Error(`Unexpected attribute "${name}" on "<${tag_name}>"`)
    }
  }

  if (cond_attr === null) {
    return new Error(`"<${tag_name}>" requires a "when" or "condition" attribute`)
  }

  return lower_jsx_attr_value(cond_attr, scope, ctx)
}

export function parse_if_chain(
  if_node: types.JSXElement,
  siblings: readonly types.JSXElement['children'][number][],
  start_index: number,
  scope: LexicalScope,
  ctx: ParseContext,
  lower_children: LowerChildrenFn
): { readonly node: Extract<SurfaceHIR, { kind: 'if' }>; readonly next_index: number } | Error {
  const branches: Array<{ readonly test: ExpressionIR | null; readonly body: SurfaceHIR[] }> = []

  // 1. Первая ветка <if>
  const first_test = extract_branch_condition(if_node, 'if', scope, ctx)

  if (first_test instanceof Error) {
    return first_test
  }

  const first_scope = scope.child({ is_boundary: true })
  const first_body = lower_children(if_node.children, first_scope)

  if (first_body instanceof Error) {
    return first_body
  }

  scope.absorb_captures_from(first_scope)

  branches.push({ test: first_test, body: first_body })

  // 2. Сканируем последующих соседей в поисках <elif> и <else> (пропуская пустые JSXText)
  let cursor = start_index + 1
  let has_else = false

  while (cursor < siblings.length) {
    const sibling = siblings[cursor]

    // Пропускаем пробельные переносы строк между </if> и <elif>
    if (types.isJSXText(sibling) && sibling.value.trim() === '') {
      cursor++
      continue
    }

    if (!types.isJSXElement(sibling)) {
      break
    }

    const tag = get_jsx_tag_name(sibling)

    if (tag instanceof Error) {
      return tag
    }

    if (tag === 'elif') {
      if (has_else) {
        return new Error('"<elif>" cannot appear after "<else>"')
      }

      const elif_test = extract_branch_condition(sibling, 'elif', scope, ctx)
      if (elif_test instanceof Error) return elif_test

      const elif_scope = scope.child({ is_boundary: true })
      const elif_body = lower_children(sibling.children, elif_scope)
      if (elif_body instanceof Error) return elif_body
      scope.absorb_captures_from(elif_scope)

      branches.push({ test: elif_test, body: elif_body })
      cursor++
      continue

    }

    if (tag === 'else') {
      if (has_else) {
        return new Error('Duplicate "<else>" in "<if>" chain')
      }

      if (sibling.openingElement.attributes.length > 0) {
        return new Error('"<else>" does not accept any attributes')
      }

      const else_scope = scope.child({ is_boundary: true })
      const else_body = lower_children(sibling.children, else_scope)

      if (else_body instanceof Error) {
        return else_body
      }

      scope.absorb_captures_from(else_scope)

      branches.push({ test: null, body: else_body })
      has_else = true
      cursor++

      continue
    }

    // Встретился любой другой элемент — цепочка <if> закончена
    break
  }

  return {
    node: {
      id: ctx.alloc_node_id(),
      kind: 'if',
      branches,
    },
    next_index: cursor,
  }
}
