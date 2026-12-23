import { types, generate } from '@babel/core'
import { unwrap } from './unwrap'
import type { SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { LexicalScope } from './scope'
import type { ParseContext } from './context'

/**
 * Извлекает SymbolId всех мутируемых переменных из левой части присваивания/обновления
 * (например, x += 10 -> [x], user.name = 'a' -> [user], [a, b] = arr -> [a, b]).
 */
export function extract_mutated_symbols(target: types.LVal | types.OptionalMemberExpression | types.AssignmentPattern | types.CallExpression, scope: LexicalScope, out = new Set<SymbolId>()): SymbolId[] {
  switch (target.type) {
    case 'Identifier':
      out.add(scope.resolve(target.name))
      break
    case 'MemberExpression':
    case 'OptionalMemberExpression': {
      if (types.isSuper(target.object)) {
        break
      }

      let current: types.Expression = target.object

      while (current.type === 'MemberExpression' || current.type === 'OptionalMemberExpression') {
        if (types.isSuper(current.object)) {
          break
        }

        current = current.object
      }

      if (current.type === 'Identifier') {
        out.add(scope.resolve(current.name))
      }

      break
    }
    case 'ArrayPattern':
      for (const element of target.elements) {
        if (!types.isRestElement(element)) {
          if (!types.isVoidPattern(element)) {
            extract_mutated_symbols(element, scope, out)
          }
        } else {
          extract_mutated_symbols(element.argument, scope, out)
        }
      }

      break
    case 'ObjectPattern':
      for (const property of target.properties) {
        if (property.type === 'ObjectProperty' && property.value.type !== 'AssignmentPattern') {
          extract_mutated_symbols(property.value as types.LVal, scope, out)
        } else if (property.type === 'RestElement') {
          extract_mutated_symbols(property.argument, scope, out)
        }
      }

      break
    case 'AssignmentPattern':
      extract_mutated_symbols(target.left, scope, out)
      break
    case 'CallExpression':
      if (types.isExpression(target.callee)) {
        extract_mutated_symbols(target.callee as types.LVal, scope, out)
      }

      break
  }

  return Array.from(out)
}

export function lower_expression(node: types.Expression, scope: LexicalScope, ctx: ParseContext): ExpressionIR | Error {
  switch (node.type) {
    // 1. Литералы
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
      return { kind: 'literal', value: node.value }

    case 'NullLiteral':
      return { kind: 'literal', value: null }

    case 'BigIntLiteral':
      return { kind: 'raw-js', code: `${node.value}n`, deps: [] }

    case 'TemplateLiteral': {
      if (node.expressions.length === 0) {
        return { kind: 'literal', value: node.quasis[0]?.value.cooked ?? '' }
      }

      // Сворачиваем шаблонные строки в цепочку бинарных сложений '+'
      let acc: ExpressionIR = { kind: 'literal', value: node.quasis[0].value.cooked ?? '' }

      for (let i = 0; i < node.expressions.length; i++) {
        const expr_node = node.expressions[i]

        if (types.isTSType(expr_node)) {
          return new Error('Unexpected TSType in TemplateLiteral')
        }

        const lowered = lower_expression(expr_node, scope, ctx)

        if (lowered instanceof Error) {
          return lowered
        }

        acc = { kind: 'binary', operator: '+', left: acc, right: lowered }

        const tail = node.quasis[i + 1]?.value.cooked ?? ''

        if (tail.length > 0) {
          acc = { kind: 'binary', operator: '+', left: acc, right: { kind: 'literal', value: tail } }
        }
      }

      return acc
    }

    // 2. Идентификаторы (включая $root и $self)
    case 'Identifier': {
      if (node.name === 'undefined') {
        return { kind: 'literal', value: undefined }
      }

      if (node.name === '$root') {
        return { kind: 'symbol-ref', id: ctx.root_ctx_sym }
      }

      if (node.name === '$self') {
        if (ctx.self_ctx_sym === null) {
          return new Error('"$self" used outside of local reactive scope $(...)')
        }

        return { kind: 'symbol-ref', id: ctx.self_ctx_sym }
      }

      return { kind: 'symbol-ref', id: scope.resolve(node.name) }
    }

    // 3. Обращения к полям (a.b, a[i], a?.b)
    case 'MemberExpression':
    case 'OptionalMemberExpression': {
      if (types.isSuper(node.object)) {
        return new Error(`Super is not supported`)
      }

      const obj = lower_expression(node.object, scope, ctx)

      if (obj instanceof Error) {
        return obj
      }

      const optional = node.type === 'OptionalMemberExpression' ? node.optional : false

      if (!node.computed) {
        if (node.property.type !== 'Identifier') {
          return new Error(`Expected Identifier in non-computed member access, got ${node.property.type}`)
        }

        return {
          kind: 'member',
          object: obj,
          property: node.property.name,
          computed: false,
          optional,
        }
      }

      if (types.isPrivateName(node.property)) {
        return new Error('Private names are not supported in MemberExpression')
      }

      const property = lower_expression(node.property, scope, ctx)

      if (property instanceof Error) {
        return property
      }

      return {
        kind: 'member',
        object: obj,
        property: property,
        computed: true,
        optional,
      }
    }

    // 4. Вызовы функций + директива $(...)
    case 'CallExpression': {
      // Распознаём директиву $(...) внутри выражения (например, const u = $(<div>...</div>))
      if (types.isIdentifier(node.callee, { name: '$' })) {
        if (node.arguments.length !== 1) {
          return new Error(`"$()" directive expects exactly 1 argument, got ${node.arguments.length}`)
        }

        const arg = node.arguments[0]

        if (!types.isJSXElement(arg) && !types.isJSXFragment(arg)) {
          return new Error(`"$()" directive expects JSX element or fragment, got ${arg.type}`)
        }

        const self_id = scope.declare('$self', 'self_ctx', { owner: { type: 'none' } })
        const reactive_scope = scope.child({
          owner: { type: 'local', id: self_id },
          is_boundary: true,
        })

        reactive_scope.bind('$self', self_id)

        const inner_ctx: ParseContext = { ...ctx, self_ctx_sym: self_id }
        const body = inner_ctx.lower_jsx_element(arg, reactive_scope)

        if (body instanceof Error) {
          return body
        }

        return {
          kind: 'reactive-expr',
          self: self_id,
          body,
          captures: reactive_scope.captured_symbols,
        }
      }

      if (!types.isExpression(node.callee)) {
        return new Error(`Unsupported callee type: ${node.callee.type}`)
      }

      const callee = lower_expression(node.callee, scope, ctx)

      if (callee instanceof Error) {
        return callee
      }

      const args: ExpressionIR[] = []

      for (const arg of node.arguments) {
        if (arg.type === 'SpreadElement' || arg.type === 'ArgumentPlaceholder') {
          return new Error(`Unsupported call argument type: ${arg.type}`)
        }

        const lowered_arg = lower_expression(arg, scope, ctx)

        if (lowered_arg instanceof Error) {
          return lowered_arg
        }

        args.push(lowered_arg)
      }

      return { kind: 'call', callee, args }
    }

    // 5. Операторы (бинарные, логические, унарные, тернарные, присваивание, инкремент)
    case 'BinaryExpression':
    case 'LogicalExpression': {
      if (node.left.type === 'PrivateName') {
        return new Error('PrivateName in BinaryExpression is not supported')
      }

      const left = lower_expression(node.left, scope, ctx)

      if (left instanceof Error) {
        return left
      }

      const right = lower_expression(node.right, scope, ctx)

      if (right instanceof Error) {
        return right
      }

      return { kind: 'binary', operator: node.operator, left, right }
    }

    case 'UnaryExpression': {
      const argument = lower_expression(node.argument, scope, ctx)

      if (argument instanceof Error) {
        return argument
      }

      return { kind: 'unary', operator: node.operator, argument, prefix: node.prefix }
    }

    case 'ConditionalExpression': {
      const test = lower_expression(node.test, scope, ctx)

      if (test instanceof Error) {
        return test
      }

      const consequent = lower_expression(node.consequent, scope, ctx)

      if (consequent instanceof Error) {
        return consequent
      }

      const alternate = lower_expression(node.alternate, scope, ctx)

      if (alternate instanceof Error) {
        return alternate
      }

      return { kind: 'conditional', test, consequent, alternate }
    }

    case 'AssignmentExpression': {
      const left = lower_expression(node.left as types.Expression, scope, ctx)

      if (left instanceof Error) {
        return left
      }

      const right = lower_expression(node.right, scope, ctx)

      if (right instanceof Error) {
        return right
      }

      return { kind: 'assign', operator: node.operator, left, right }
    }

    case 'UpdateExpression': {
      const argument = lower_expression(node.argument, scope, ctx)

      if (argument instanceof Error) {
        return argument
      }

      return { kind: 'update', operator: node.operator, argument, prefix: node.prefix }
    }

    // 6. Массивы и объекты
    case 'ArrayExpression': {
      const elements: ExpressionIR[] = []

      for (const element of node.elements) {
        if (!element) {
          elements.push({ kind: 'literal', value: undefined })
          continue
        }

        if (element.type === 'SpreadElement') {
          return new Error('SpreadElement in ArrayExpression is not supported yet')
        }

        const lowered = lower_expression(element, scope, ctx)

        if (lowered instanceof Error) {
          return lowered
        }

        elements.push(lowered)
      }

      return { kind: 'array', elements }
    }

    case 'ObjectExpression': {
      const props: Array<{ readonly key: string; readonly value: ExpressionIR }> = []

      for (const property of node.properties) {
        if (property.type !== 'ObjectProperty') {
          return new Error(`Unsupported object property type: ${property.type}`)
        }

        let key: string

        if (property.key.type === 'Identifier' && !property.computed) {
          key = property.key.name
        } else if (property.key.type === 'StringLiteral' || property.key.type === 'NumericLiteral') {
          key = String(property.key.value)
        } else {
          return new Error('Computed object keys are not supported yet')
        }

        const value = lower_expression(property.value as types.Expression, scope, ctx)

        if (value instanceof Error) {
          return value
        }

        props.push({ key, value })
      }

      return { kind: 'object', props }
    }

    // 7. Стрелочные функции (например, обработчики событий или макросы в <let>)
    case 'ArrowFunctionExpression': {
      const fn_scope = scope.child({ is_boundary: true })
      const params: SymbolId[] = []

      for (const param of node.params) {
        if (param.type !== 'Identifier') {
          return new Error(`Unsupported arrow function parameter: ${param.type}`)
        }

        params.push(fn_scope.declare(param.name, 'param'))
      }

      if (node.body.type === 'BlockStatement') {
        // Fallback на RawJS для многострочных тел стрелочных обработчиков с сохранением зависимостей
        const clean_body = unwrap(node.body)
        const deps = new Set<SymbolId>()

        collect_babel_deps(clean_body, fn_scope, deps)

        const { code } = generate(clean_body, { concise: true })

        return {
          kind: 'arrow-fn',
          params,
          body: { kind: 'raw-js', code, deps: Array.from(deps) },
          captures: fn_scope.captured_symbols,
        }
      }

      const body = lower_expression(node.body, fn_scope, ctx)

      if (body instanceof Error) {
        return body
      }

      return {
        kind: 'arrow-fn',
        params,
        body,
        captures: fn_scope.captured_symbols,
      }
    }

    // 8. Вложенный JSX внутри выражения (передача JSX как параметра)
    case 'JSXElement':
    case 'JSXFragment': {
      const body = ctx.lower_jsx_element(node, scope)

      if (body instanceof Error) {
        return body
      }

      return { kind: 'jsx-expr', body }
    }

    // 9. TypeScript-обёртки (просто снимаем приведение типов)
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSTypeAssertion':
    case 'TSInstantiationExpression':
    case 'TSNonNullExpression':
    case 'ParenthesizedExpression':
      return lower_expression(node.expression, scope, ctx)

    case 'NewExpression': {
      if (!types.isExpression(node.callee)) {
        return new Error(`Unsupported callee type in NewExpression: ${node.callee.type}`)
      }

      const callee = lower_expression(node.callee, scope, ctx)

      if (callee instanceof Error) {
        return callee
      }

      const args: ExpressionIR[] = []

      for (const arg of node.arguments) {
        if (!types.isExpression(arg)) {
          return new Error(`Unsupported argument type in NewExpression: ${arg.type}`)
        }

        const lowered = lower_expression(arg, scope, ctx)

        if (lowered instanceof Error) {
          return lowered
        }

        args.push(lowered)
      }

      return { kind: 'new', callee, args }
    }

    default:
      return new Error(`Unsupported Babel expression type: ${node.type}`)
  }
}

/** Вспомогательный сборщик SymbolId для RawJS-блоков */
function collect_babel_deps(node: types.Node, scope: LexicalScope, out: Set<SymbolId>): void {
  if (types.isIdentifier(node)) {
    out.add(scope.resolve(node.name))

    return
  }

  for (const key of Object.keys(node) as (keyof types.Node)[]) {
    const value = node[key]

    if (Array.isArray(value)) {
      for (const item of value) {
        if (types.isNode(item)) {
          collect_babel_deps(item as types.Node, scope, out)
        }
      }
    } else if (types.isNode(value)) {
      collect_babel_deps(value as types.Node, scope, out)
    }
  }
}
