import { types } from '@babel/core'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { LexicalScope } from './scope'
import type { ParseContext } from './context'
import { get_jsx_tag_name, lower_jsx_attr_value } from './tags/attribute'
import { parse_let_tag } from './tags/let'
import { parse_if_chain } from './tags/if'
import { parse_for_tag } from './tags/for'
import { parse_mount_tag } from './tags/mount'
import { parse_target_tag } from './tags/target'

function is_component_tag(tag_name: string): boolean {
  const first = tag_name[0]

  return first !== undefined && first >= 'A' && first <= 'Z'
}

/**
 * Превращает список дочерних JSX-узлов в плоский массив SurfaceHIR.
 * Использует курсор `cursor`, чтобы цепочки <if>/<elif>/<else> могли забирать соседние ветки.
 */
export function lower_jsx_children(children: readonly types.JSXElement['children'][number][], scope: LexicalScope, ctx: ParseContext): SurfaceHIR[] | Error {
  const result: SurfaceHIR[] = []

  for (let cursor = 0; cursor < children.length;) {
    const child = children[cursor]

    // 1. Статический текст
    if (types.isJSXText(child)) {
      const cleaned = normalize_jsx_text(child.value)

      if (cleaned.length > 0) {
        result.push({
          id: ctx.alloc_node_id(),
          kind: 'text',
          expression: { kind: 'literal', value: cleaned },
        })
      }

      cursor++

      continue
    }

    // 2. Выражение в фигурных скобках {expression}
    if (types.isJSXExpressionContainer(child)) {
      if (types.isJSXEmptyExpression(child.expression)) {
        cursor++
        continue
      }

      const expression = ctx.lower_expression(child.expression, scope)

      if (expression instanceof Error) {
        return expression
      }

      result.push({
        id: ctx.alloc_node_id(),
        kind: 'text',
        expression: expression,
      })

      cursor++

      continue
    }

    // 3. Вложенный JSXFragment <>...</> — разворачиваем в плоский список
    if (types.isJSXFragment(child)) {
      const frag_items = lower_jsx_children(child.children, scope, ctx)

      if (frag_items instanceof Error) {
        return frag_items
      }

      result.push(...frag_items)

      cursor++

      continue
    }

    // 4. Вложенный JSXElement
    if (types.isJSXElement(child)) {
      const tag = get_jsx_tag_name(child)
      if (tag instanceof Error) return tag

      // 4.1. Цепочка <if> / <elif> / <else>
      if (tag === 'if') {
        const chain = parse_if_chain(child, children, cursor, scope, ctx, (children, scope) => lower_jsx_children(children, scope, ctx))

        if (chain instanceof Error) {
          return chain
        }

        result.push(chain.node)

        cursor = chain.next_index

        continue
      }

      if (tag === 'elif' || tag === 'else') {
        return new Error(`Unexpected "<${tag}>" without preceding "<if>"`)
      }

      // 4.2. Остальные компиляторные теги (<let>, <for>, <mount>, <target>)
      if (tag === 'let') {
        const let_items = parse_let_tag(child, scope, ctx, (children, scope) => lower_jsx_children(children, scope, ctx))

        if (let_items instanceof Error) {
          return let_items
        }

        result.push(...let_items)

        cursor++

        continue
      }

      if (tag === 'for') {
        const for_node = parse_for_tag(child, scope, ctx, (children, scope) => lower_jsx_children(children, scope, ctx))

        if (for_node instanceof Error) {
          return for_node
        }

        result.push(for_node)

        cursor++

        continue
      }

      if (tag === 'mount') {
        const mount_node = parse_mount_tag(child, scope, ctx)

        if (mount_node instanceof Error) {
          return mount_node
        }

        result.push(mount_node)

        cursor++

        continue
      }

      if (tag === 'target') {
        const target_node = parse_target_tag(child, scope, ctx, (children, scope) => lower_jsx_children(children, scope, ctx))

        if (target_node instanceof Error) {
          return target_node
        }

        result.push(target_node)

        cursor++

        continue
      }

      // 4.3. Пользовательский компонент (<MyComp a={1}>...</MyComp>)
      if (is_component_tag(tag)) {
        const call_node = lower_component_call(child, tag, scope, ctx)

        if (call_node instanceof Error) {
          return call_node
        }

        result.push(call_node)

        cursor++

        continue
      }

      // 4.4. Обычный DOM/SVG элемент (<div class={cls}>...</div>)
      const element_node = lower_dom_element(child, tag, scope, ctx)

      if (element_node instanceof Error) {
        return element_node
      }

      result.push(element_node)

      cursor++

      continue
    }

    return new Error(`Unsupported JSX child type: ${child.type}`)
  }

  return result
}

/** Точка входа для одиночного JSXElement или JSXFragment (используется из ParseContext) */
export function lower_jsx_root(
  node: types.JSXElement | types.JSXFragment,
  scope: LexicalScope,
  ctx: ParseContext
): SurfaceHIR[] | Error {
  return lower_jsx_children([node], scope, ctx)
}

/** Парсит обычный HTML/SVG тег */
function lower_dom_element(
  node: types.JSXElement,
  tag: string,
  scope: LexicalScope,
  ctx: ParseContext
): Extract<SurfaceHIR, { kind: 'element' }> | Error {
  const attributes: Array<{ name: string; value: ExpressionIR }> = []

  for (const attr of node.openingElement.attributes) {
    if (!types.isJSXAttribute(attr)) {
      return new Error(`Unsupported spread attribute on "<${tag}>"`)
    }

    const attr_name = types.isJSXIdentifier(attr.name)
      ? attr.name.name
      : types.isJSXNamespacedName(attr.name)
        ? `${attr.name.namespace.name}:${attr.name.name.name}`
        : null

    if (!attr_name) {
      return new Error(`Unsupported attribute name on "<${tag}>"`)
    }

    const value = lower_jsx_attr_value(attr, scope, ctx)

    if (value instanceof Error) {
      return value
    }

    attributes.push({ name: attr_name, value })
  }

  const children = lower_jsx_children(node.children, scope, ctx)

  if (children instanceof Error) {
    return children
  }

  return {
    id: ctx.alloc_node_id(),
    kind: 'element',
    tag,
    attributes,
    children,
  }
}

/**
 * Парсит вызов компонента <Comp propA={1} propB={2}>children</Comp>
 * Передаёт один объект-аргумент { propA: 1, propB: 2, children: jsx-expression } (если есть пропсы или дети).
 */
/**
 * Парсит вызов компонента <Comp a={1} b={2}>children</Comp>
 * Передаёт атрибуты как позиционные аргументы [1, 2, jsx-expression(children)].
 */
function lower_component_call(
  node: types.JSXElement,
  tag: string,
  scope: LexicalScope,
  ctx: ParseContext
): Extract<SurfaceHIR, { kind: 'call-node' }> | Error {
  const callee = scope.resolve(tag)
  const args: ExpressionIR[] = []

  for (const attr of node.openingElement.attributes) {
    if (!types.isJSXAttribute(attr) || !types.isJSXIdentifier(attr.name)) {
      return new Error(`Unsupported prop on "<${tag}>"`)
    }

    const value = lower_jsx_attr_value(attr, scope, ctx)

    if (value instanceof Error) {
      return value
    }

    args.push(value)
  }

  if (node.children.length > 0) {
    const children_body = lower_jsx_children(node.children, scope, ctx)

    if (children_body instanceof Error) {
      return children_body
    }

    if (children_body.length > 0) {
      args.push({ kind: 'jsx-expr', body: children_body })
    }
  }

  return {
    id: ctx.alloc_node_id(),
    kind: 'call-node',
    callee,
    args,
  }
}


/** Стандартная JSX-нормализация пробелов (убирает переносы строк с отступами, сохраняя внутренние пробелы) */
function normalize_jsx_text(raw: string): string {
  if (!raw.includes('\n')) {
    return raw
  }

  return raw
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join(' ')
}
