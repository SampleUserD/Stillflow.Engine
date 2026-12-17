import { traverse, types } from '@babel/core'
import { DesugaredEvent, DesugaringNode, ExpressionNode, Hoisting, Phase03Context, Step } from '@/stillflow-new-compiler/00-00-shared'

// Если расширить DesugaringNode узлом 'hoisted-scope' (аналог 'local-scope', но эмитит const):
// { id: number, kind: 'hoisted-scope', bindings: HoistedBinding[], body: DesugaringNode[] }

function captures_any(node: types.Node, forbidden: ReadonlySet<string>): boolean {
  let found = false

  traverse.cheap(node, current => {
    if (found) {
      return
    }

    if (types.isIdentifier(current) && forbidden.has(current.name)) {
      found = true
    }
  })

  return found
}

export const hoist_pure_closures: Step<DesugaringNode, DesugaringNode, Phase03Context> = (node, context) => {
  let mangle_index = 0

  const extract_from_expression = (node: ExpressionNode, variables: ReadonlySet<string>, hoisted_out: Hoisting[]): ExpressionNode => {
    const ast = node.expression

    const has_captures = captures_any(ast, variables)
    const is_function = types.isFunctionExpression(ast) || types.isArrowFunctionExpression(ast)

    if (!has_captures && is_function) {
      const name = `__sf_fn_${mangle_index++}`

      hoisted_out.push({
        name,
        initializer: node
      })

      return {
        id: context.ids.next(),
        kind: 'expression',
        expression: types.identifier(name)
      }
    }

    return node
  }

  const visit = (node: DesugaringNode, variables: ReadonlySet<string>, hoisted_out: Hoisting[] | null): DesugaringNode => {
    if (node.kind === 'soa-loop' || node.kind === 'aos-loop') {
      const next_variables = new Set(variables)

      next_variables.add('$index')
      next_variables.add('$it')

      const loop_hoisted: Hoisting[] = []

      const new_body = node.body.map(child => visit(child, next_variables, loop_hoisted))

      const updated_loop: DesugaringNode = { ...node, body: new_body }

      if (loop_hoisted.length > 0) {
        return {
          id: context.ids.next(),
          kind: 'hoisting-scope',
          bindings: loop_hoisted,
          body: [updated_loop],
        }
      }

      return updated_loop
    }

    if (node.kind === 'dynamic-element') {
      const next_events: Record<string, DesugaredEvent> = {}

      for (const [key, event] of Object.entries(node.events)) {
        next_events[key] = {
          handler: hoisted_out ? extract_from_expression(event.handler, variables, hoisted_out) : event.handler,
          payload: event.payload
        }
      }

      const next_attrs: Record<string, ExpressionNode> = {}

      for (const [key, attribute] of Object.entries(node.dynamic_attributes)) {
        next_attrs[key] = hoisted_out ? extract_from_expression(attribute, variables, hoisted_out) : attribute
      }

      return {
        ...node,
        dynamic_attributes: next_attrs,
        events: next_events,
        children: node.children.map(child => visit(child, variables, hoisted_out)),
      }
    }

    if (node.kind === 'static-element') {
      return {
        ...node,
        children: node.children.map(child => visit(child, variables, hoisted_out)),
      }
    }

    if (node.kind === 'local-scope') {
      const next_variables = new Set(variables)

      if (hoisted_out) {
        next_variables.add(node.name)
      }

      // <let> внутри цикла тоже считается переменной цикла
      return {
        ...node,
        body: node.body.map(child => visit(child, next_variables, hoisted_out)),
      }
    }

    if (node.kind === 'branch-block') {
      return {
        ...node,
        branches: node.branches.map(branch => {
          return {
            ...branch,
            body: branch.body.map(child => visit(child, variables, hoisted_out)),
          }
        }),
      }
    }

    if (node.kind === 'target-boundary') {
      return {
        ...node,
        body: node.body.map(child => visit(child, variables, hoisted_out))
      }
    }

    return node
  }

  for (const [name, definition] of [...context.desugared_components]) {
    context.desugared_components.set(name, visit(definition, new Set(), null))
  }

  return visit(node, new Set(), null)
}