import type { Component } from "@/stillflow-compiler/abstracts/vm.target"
import type { AnnotatedNode } from "@/stillflow-compiler/phases/desugaring"
import type { CollectContext } from "@/stillflow-compiler/phases/new.collect/types"

function escape_for_regular_expression(identifier: string): string {
  return identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function capture_identifier_only(identifier: string): RegExp {
  return new RegExp(`(?<![.\\w$])${escape_for_regular_expression(identifier)}(?![\\w$])`, 'g')
}

function wrap_in_parenthesis(expression: string): string {
  return `(${expression})`
}

function is_object_pattern_component(definition: Component, props: Record<string, string>): boolean {
  const parameters_count = definition.parameters.ids.length + Object.keys(definition.parameters.defaults).length

  if (parameters_count <= 1) {
    return true
  }

  return definition.parameters.ids[0] in props === false
}

function macros_replace(code: string, substitutions: Readonly<Record<string, string>>): string {
  const identifiers = Object.keys(substitutions)

  if (identifiers.length === 0) {
    return code
  }

  identifiers.sort((a, b) => b.length - a.length)

  let resultative_code = code

  for (const identifier of identifiers) {
    const capture = capture_identifier_only(identifier)

    resultative_code = resultative_code.replace(capture, wrap_in_parenthesis(substitutions[identifier]))
  }

  return resultative_code
}

function macros_build_substitutions(node: AnnotatedNode, definition: Component): Record<string, string> {
  const passed_through_attributes: Record<string, string> = {}

  for (const attribute of node.desugar_meta.clean_attributes) {
    if (attribute.type === 'static') {
      passed_through_attributes[attribute.name] = JSON.stringify(attribute.value)
    } else if (attribute.type === 'boolean') {
      passed_through_attributes[attribute.name] = 'true'
    } else if (attribute.type === 'expression') {
      passed_through_attributes[attribute.name] = attribute.code
    }
  }

  const substitutions: Record<string, string> = {}
  const parameters: readonly string[] = definition.parameters.ids

  if (is_object_pattern_component(definition, passed_through_attributes)) {
    const object_pattern_name = parameters[0]

    for (const [key, value] of Object.entries(passed_through_attributes)) {
      substitutions[`${object_pattern_name}.${key}`] = value
    }
  } else {
    for (const parameter of parameters) {
      if (parameter in passed_through_attributes) {
        substitutions[parameter] = passed_through_attributes[parameter]
      } else if (parameter in definition.parameters.defaults) {
        substitutions[parameter] = definition.parameters.defaults[parameter]
      }
    }
  }

  return substitutions
}

function macros_substitute(node: AnnotatedNode, substitutions: Readonly<Record<string, string>>): AnnotatedNode {
  const identifiers = Object.keys(substitutions)

  if (identifiers.length === 0) {
    return node
  }

  let resultative_node = node.node

  if (resultative_node.kind === 'Expression') {
    resultative_node = {
      ...resultative_node,
      code: macros_replace(resultative_node.code, substitutions)
    }
  }

  if (resultative_node.kind === 'DynamicText') {
    resultative_node = {
      ...resultative_node,
      value: {
        ...resultative_node.value,
        code: macros_replace(resultative_node.value.code, substitutions)
      }
    }
  }

  const substituted_attributes = node.desugar_meta.clean_attributes.map(attribute => {
    if (attribute.type === 'expression' || attribute.type === 'spread') {
      return { ...attribute, code: macros_replace(attribute.code, substitutions) }
    }

    return attribute
  })

  const substituted_events = node.desugar_meta.events.map(event => {
    return {
      ...event,
      handler: macros_replace(event.handler, substitutions)
    }
  })

  const substituted_locals = node.desugar_meta.declarations.map(declarartion => {
    return {
      ...declarartion,
      initializer: macros_replace(declarartion.initializer, substitutions)
    }
  })

  let substituted_for: typeof node.desugar_meta.for_specs = undefined

  if (node.desugar_meta.for_specs !== undefined) {
    substituted_for = {
      ...node.desugar_meta.for_specs,
      select_code: macros_replace(node.desugar_meta.for_specs.select_code, substitutions)
    }
  }

  let substituted_branches: typeof node.desugar_meta.branches = undefined

  if (node.desugar_meta.branches !== undefined) {
    substituted_branches = node.desugar_meta.branches.map(branch => {
      const condition = branch.condition === null ? null : macros_replace(branch.condition, substitutions)
      const children = branch.children.map(child => macros_substitute(child, substitutions))

      return {
        ...branch,
        condition,
        children
      }
    })
  }

  const substituted_children = node.children.map(child => macros_substitute(child, substitutions))

  return {
    ...node,
    node: resultative_node,
    children: substituted_children,
    desugar_meta: {
      ...node.desugar_meta,
      clean_attributes: substituted_attributes,
      declarations: substituted_locals,
      branches: substituted_branches,
      for_specs: substituted_for,
      events: substituted_events,
    }
  }
}

function macros(call_node: AnnotatedNode, node: AnnotatedNode, definition: Component): AnnotatedNode {
  return macros_substitute(
    node,
    macros_build_substitutions(
      call_node,
      definition
    )
  )
}

export type ResolveComponentState =
  | { status: 'recursive' }
  | { status: 'external' }
  | { status: 'inlined', target: AnnotatedNode, next: CollectContext['scope'] }

export function resolve_component(context: CollectContext, compile: (element: unknown) => AnnotatedNode): ResolveComponentState | null {
  if (context.target.type !== 'component') {
    return null
  }

  if (context.scope.ancestors.includes(context.target.name)) {
    return { status: 'recursive' }
  }

  if (context.registries.components.has(context.target.name) === false) {
    return { status: 'external' }
  }

  const body = compile(context.target.component.body)

  return {
    status: 'inlined',
    target: macros(context.target.callsite, body, context.target.component),
    next: context.scope.enter_component(context.target.name)
  }
}  