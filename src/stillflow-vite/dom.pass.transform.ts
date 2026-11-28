import { Fabric } from "@/stillflow-vite/vm-compiler/fabric"
import { DelegatedEvent, ExpressionNode, ForNode, IfNode, StillflowNode, TextNode } from "@/stillflow-vite/vm-compiler/nodes"
import { Component } from "@/stillflow-vite/vm-abstract/vm.target"
import { types, generate, traverse } from "@babel/core"

export interface ComponentIR {
  readonly name: string
  readonly params: {
    readonly ids: readonly string[],
    readonly defaults: Record<string, string>
  }
  readonly body: StillflowNode
}

export interface TransformResult {
  readonly root: StillflowNode
  readonly components: Map<string, ComponentIR>
}

type FirstChildHook = (node: types.JSXElement, dynamics: Record<string, ExpressionNode>, children: StillflowNode[]) => StillflowNode

type SiblingHook = (previous: StillflowNode | undefined, properties: Record<string, ExpressionNode>, children: StillflowNode[]) => void

export function transform(node: types.Node, raw_components: Map<string, Component>): TransformResult {
  const RESERVED: Record<string, FirstChildHook> = {
    'for': transform_for,
    'if': transform_if
  }

  const DYNAMIC_TABLE: Record<string, string> = {
    'class': 'className'
  }

  const BUILTIN_GLOBALS = new Set([
    'String', 'Number', 'Boolean', 'Array', 'Object', 'Math', 'JSON', 'Date', 'RegExp', 'Map', 'Set',
    'console', 'window', 'document', 'undefined', 'NaN', 'Infinity', 'isNaN', 'parseInt', 'parseFloat'
  ])

  const CONTINUATIONS: Record<string, SiblingHook> = {
    elif(previous, properties, children) {
      if (previous === undefined || previous.kind !== 'If') {
        throw new Error(`<elif> must immediately follow an <if> or an <elif> tag`)
      }

      if (previous.branches.at(-1)?.condition === undefined) {
        throw new Error(`Unexpected <elif> after <else> `)
      }

      if ('condition' in properties === false) {
        throw new Error(`<elif> must contain a "condition" attribute`)
      }

      previous.branches.push({ condition: properties['condition'], children })
    },

    else(previous, properties, children) {
      if (!previous || previous.kind !== 'If') {
        throw new Error(`<else> must immediately follow an <if> or <elif> tag`)
      }

      if (previous.branches.at(-1)?.condition === undefined) {
        throw new Error(`Duplicate <else> for the same <if>`)
      }

      previous.branches.push({ children })
    }
  }

  function map_dynamic_property(name: string): string {
    if (name in DYNAMIC_TABLE) {
      return DYNAMIC_TABLE[name]
    }

    return name
  }

  function get_name(name: types.JSXNamespacedName | types.JSXIdentifier | types.JSXMemberExpression): string {
    if (types.isJSXNamespacedName(name)) {
      return `${name.namespace.name}:${name.name.name}`
    }

    if (types.isJSXIdentifier(name)) {
      return `${name.name}`
    }

    if (types.isJSXMemberExpression(name)) {
      return `${get_name(name.object)}.${name.property}`
    }
  }

  function unwrap_ts_types(node: types.Expression): types.Expression {
    while (types.isTSAsExpression(node) || types.isTSSatisfiesExpression(node) || types.isTSTypeAssertion(node) || types.isTSNonNullExpression(node)) {
      node = node.expression
    }

    return node
  }

  function visit(node: types.Node): StillflowNode | null {
    if (types.isJSXText(node) || types.isJSXExpressionContainer(node)) {
      return transform_text(node)
    }

    if (types.isJSXElement(node)) {
      return transform_element(node)
    }

    throw new Error(`Undefined node ${node.type} at ${node.loc.filename} ${node.loc.start.line}:${node.loc.start.column}`)
  }

  function transform_expression_node(node: types.Expression): ExpressionNode {
    const refs = new Set<string>()
    const expression = node

    const wrapper = types.file(
      types.program([
        types.expressionStatement(expression)
      ])
    )

    traverse(wrapper, {
      Identifier(path) {
        if (!path.isReferencedIdentifier()) {
          return
        }

        const name = path.node.name

        if (BUILTIN_GLOBALS.has(name)) {
          return
        }

        if (path.scope.hasBinding(name)) {
          return
        }

        refs.add(name)
      }
    })

    let code = generate(unwrap_ts_types(expression)).code

    return Fabric.expression(code, Array.from(refs))
  }

  function transform_expression(node: types.JSXExpressionContainer): ExpressionNode {
    const expression = node.expression

    if (types.isJSXEmptyExpression(expression)) {
      throw new Error(`We do not support JSX empty expressions at ${expression.loc.filename} ${expression.loc.start.line}:${expression.loc.start.column}`)
    }

    return transform_expression_node(expression)
  }

  function transform_text(node: types.JSXText | types.JSXExpressionContainer): TextNode {
    if (types.isJSXText(node)) {
      const value = node.value.replace(/\s*\n\s*/g, String())

      if (value !== String()) {
        return Fabric.text(value)
      }
    }

    if (types.isJSXExpressionContainer(node)) {
      return Fabric.text(transform_expression(node))
    }

    return null
  }

  function transform_for(_: types.JSXElement, dynamics: Record<string, ExpressionNode>, children: StillflowNode[]): ForNode {
    if ('select' in dynamics === false) {
      throw new Error(`For expression should contain select attribute`)
    }

    if (children.length < 1) {
      throw new Error(`For should have at least one child`)
    }

    const select = dynamics['select']

    return Fabric.for(select, '$it', '$index', children)
  }

  function transform_if(_: types.JSXElement, dynamics: Record<string, ExpressionNode>, children: StillflowNode[]): IfNode {
    if ('condition' in dynamics === false) {
      throw new Error(`<if> must contain a "condition" attribute`)
    }

    return Fabric.if([{ condition: dynamics['condition'], children }])
  }

  function parse_element_parts(node: types.JSXElement) {
    const statics: Record<string, string> = {}
    const dynamics: Record<string, ExpressionNode> = {}
    const events: Record<string, DelegatedEvent> = {}

    const tag = get_name(node.openingElement.name)
    const attributes = node.openingElement.attributes

    for (const attribute of attributes) {
      if (!types.isJSXAttribute(attribute)) {
        throw new Error(`We do not support spread attributes at ${attribute.loc.filename} ${attribute.loc.start.line}:${attribute.loc.start.column}`)
      }

      const name = get_name(attribute.name)
      const value = attribute.value

      if (!value) {
        throw new Error(`We do not support empty attribute values at ${attribute.loc.filename} ${attribute.loc.start.line}:${attribute.loc.start.column}`)
      }

      if (types.isStringLiteral(value)) {
        statics[name] = value.value
      }

      if (types.isJSXExpressionContainer(value)) {
        if (types.isJSXEmptyExpression(value.expression)) {
          throw new Error(`We don't support JSX empty expressions at ${value.expression.loc.filename} ${value.expression.loc.start.line}:${value.expression.loc.start.column}`)
        }

        if (name.startsWith('sf:')) {
          const event_name = name.slice('sf:'.length)
          const expression = unwrap_ts_types(value.expression)

          if (!types.isArrayExpression(expression)) {
            throw new Error(`In sf.${event_name} expected array expression at ${expression.loc.filename} ${expression.loc.start.line}:${expression.loc.start.column}`)
          }

          if (types.isSpreadElement(expression.elements[0]) || types.isSpreadElement(expression.elements[1])) {
            throw new Error(`We don not support spread elements in tuple sf.${event_name} at ${expression.loc.filename} ${expression.loc.start.line}:${expression.loc.start.column}`)
          }

          events[event_name] = {
            handler: transform_expression_node(expression.elements[0]),
            data: transform_expression_node(expression.elements[1])
          }
        } else {
          dynamics[map_dynamic_property(name)] = transform_expression(value)
        }
      }

      if (types.isJSXElement(value) || types.isJSXFragment(value)) {
        throw new Error(`We do not support attribute values such as JSXElement or JSXFragment at ${attribute.loc.filename} ${attribute.loc.start.line}:${attribute.loc.start.column}`)
      }
    }

    return {
      tag,
      statics,
      dynamics,
      events
    }
  }

  function parse_element_children(node: types.JSXElement, hook: (child: types.JSXElement, children: StillflowNode[]) => boolean): StillflowNode[] {
    const children: StillflowNode[] = []

    for (const child of node.children) {
      if (types.isJSXElement(child)) {
        const skip = hook(child, children)

        if (skip) {
          continue
        }
      }

      const transformed_child = visit(child)

      if (transformed_child !== null) {
        children.push(transformed_child)
      }
    }

    return children
  }

  function transform_element(node: types.JSXElement): StillflowNode {
    const { statics, dynamics, tag, events } = parse_element_parts(node)

    const children = parse_element_children(node, function child_hook(child, children) {
      const child_tag = get_name(child.openingElement.name)

      if (child_tag in CONTINUATIONS) {
        const { dynamics } = parse_element_parts(child)
        const branch_children = parse_element_children(child, child_hook)

        CONTINUATIONS[child_tag](children.at(-1), dynamics, branch_children)

        return true
      }

      return false
    })

    if (tag in RESERVED) {
      return RESERVED[tag](node, dynamics, children)
    }

    if (raw_components.has(tag)) {
      return Fabric.call(tag, dynamics)
    }

    return Fabric.element(tag, statics, dynamics, children, events)
  }

  const root = visit(node)!

  const components = new Map<string, ComponentIR>()

  for (const [name, component] of raw_components) {
    components.set(name, {
      name,
      params: component.parameters,
      body: visit(component.body)!
    })
  }

  return { root, components }
}