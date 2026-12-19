import { traverse, types } from '@babel/core'

import {
  DesugaringNode,
  StaticText,
  DynamicText,
  DynamicElement,
  StaticElement,
  SoALoop,
  AoSLoop,
  BranchBlock,
  LocalScope,
  SubroutineCall,
  HIRNode,
  RawExpressionNode,
  Phase0301Context,
  Step,
  pipe,
  guard,
  choice,
  iterate,
  Phase03Context,
  MountCall,
  DesugaredEvent,
  TargetBoundary
} from '@/stillflow-new-compiler/00-00-shared'
import { HelperEntry, LexicalScope } from '@/stillflow-new-compiler/vm-abstracts/vm.target'

const EXPANDED_CACHE = new WeakMap<types.Node, types.Expression>()

const is_static_text = (node: DesugaringNode): node is StaticText => node.kind === 'static-text'
const is_dynamic_text = (node: DesugaringNode): node is DynamicText => node.kind === 'dynamic-text'
const is_static_element = (node: DesugaringNode): node is StaticElement => node.kind === 'static-element'
const is_dynamic_element = (node: DesugaringNode): node is DynamicElement => node.kind === 'dynamic-element'
const is_soa_loop = (node: DesugaringNode): node is SoALoop => node.kind === 'soa-loop'
const is_aos_loop = (node: DesugaringNode): node is AoSLoop => node.kind === 'aos-loop'
const is_branch_block = (node: DesugaringNode): node is BranchBlock => node.kind === 'branch-block'
const is_local_scope = (node: DesugaringNode): node is LocalScope => node.kind === 'local-scope'
const is_subroutine_call = (node: DesugaringNode): node is SubroutineCall => node.kind === 'subroutine-call'
const is_mount_call = (node: DesugaringNode): node is MountCall => node.kind === 'mount-call'
const is_target_boundary = (node: DesugaringNode): node is TargetBoundary => node.kind === 'target-boundary'

export function substitute_babel_expression(expression: types.Expression, substitutions: ReadonlyMap<string, HIRNode>, context: Phase0301Context, { scope, seen }: { scope: LexicalScope | null, seen: ReadonlySet<types.Node> } = { scope: null, seen: new Set() }): types.Expression {
  const resolve_id = (id: types.Identifier): types.Expression => {
    const local = substitutions.get(id.name)

    if (local?.kind === 'expression') {
      return types.cloneNode(local.expression, true)
    }

    if (local?.kind === 'text') {
      return types.stringLiteral(local.text)
    }

    const helper = lookup_helper(id.name, scope)

    if (helper && !seen.has(helper.node) && needs_helper_expansion(helper, substitutions, context.filename)) {
      return expand_helper(helper, substitutions, seen, context)
    }

    return id
  }

  if (types.isIdentifier(expression)) {
    return resolve_id(expression)
  }

  const cloned = types.cloneNode(expression, true)
  const replacements: Array<() => void> = []

  traverse.cheap(cloned, node => {
    for (const key of types.VISITOR_KEYS[node.type] || []) {
      const skip =
        ((types.isMemberExpression(node) || types.isOptionalMemberExpression(node)) && key === 'property' && !(node as types.MemberExpression).computed ||
          (types.isObjectProperty(node) && key === 'key')) ||
        (types.isFunction(node) && (key === 'id' || key === 'params'))

      if (skip) {
        continue
      }

      const value = (node as any)[key]

      if (Array.isArray(value)) {
        value.forEach((element, index) => {
          if (element && types.isIdentifier(element)) {
            const resolved_id = resolve_id(element)

            replacements.push(() => value[index] = resolved_id)
          }
        })
      } else if (value && types.isIdentifier(value)) {
        replacements.push(() => (node as any)[key] = resolve_id(value))
      }
    }
  })

  for (const apply of replacements) {
    apply()
  }

  return cloned
}

function contains_compiler_directives(node: types.Node): boolean {
  let found = false

  traverse.cheap(node, (n) => {
    if (
      types.isCallExpression(n) &&
      types.isIdentifier(n.callee) &&
      (n.callee.name === '$' || n.callee.name === '$patch')
    ) {
      found = true
    }
  })

  return found
}

function needs_helper_expansion(
  entry: Pick<HelperEntry, 'node' | 'lexical_scope' | 'is_local' | 'filename'>,
  substitutions: ReadonlyMap<string, HIRNode>,
  current_filename?: string
): boolean {
  // 1. Локальные функции, объявленные внутри тела компонента (не на уровне модуля),
  // после инлайнинга компонента исчезнут из области видимости — их нужно встраивать!
  if (entry.is_local) return true

  if (current_filename !== undefined && entry.filename !== current_filename) return true

  // 2. Модульные функции встраиваем только если в них есть директивы $ / $patch или ссылки на пропсы
  if (contains_compiler_directives(entry.node)) return true
  if (substitutions.size === 0) return false

  let uses_sub = false
  traverse.cheap(entry.node, (n) => {
    if (types.isIdentifier(n) && substitutions.has(n.name)) {
      uses_sub = true
    }
  })
  return uses_sub
}

function lookup_helper(name: string, scope: LexicalScope | null): HelperEntry | undefined {
  for (let current = scope; current; current = current.parent) {
    const found = current.helpers.get(name)

    if (found !== undefined) {
      return found
    }
  }
}

function expand_helper(entry: Pick<HelperEntry, 'node' | 'lexical_scope'>, substitutions: ReadonlyMap<string, HIRNode>, seen: ReadonlySet<types.Node>, context: Phase0301Context): types.Expression {
  const can_cache = substitutions.size === 0

  if (can_cache) {
    const cached = EXPANDED_CACHE.get(entry.node)

    if (cached) {
      return types.cloneNode(cached, true)
    }
  }

  const next_seen = new Set(seen).add(entry.node)
  const cloned_node = types.cloneNode(entry.node, true) as types.FunctionExpression | types.ArrowFunctionExpression
  const opts = { scope: entry.lexical_scope, seen: next_seen }

  if (can_cache) {
    EXPANDED_CACHE.set(entry.node, cloned_node)
  }

  try {
    if (types.isBlockStatement(cloned_node.body)) {
      const replacements: Array<() => void> = []

      traverse.cheap(cloned_node.body, node => {
        for (const key of types.VISITOR_KEYS[node.type] || []) {
          const value = (node as any)[key]
          const skip =
            ((types.isMemberExpression(node) || types.isOptionalMemberExpression(node)) && key === 'property' && !(node as types.MemberExpression).computed) ||
            (types.isObjectProperty(node) && key === 'key') ||
            (types.isFunction(node) && (key === 'id' || key === 'params'))

          if (skip) {
            continue
          }

          if (Array.isArray(value)) {
            value.forEach((element, idx) => {
              if (element && types.isExpression(element)) {
                const resolved = substitute_babel_expression(element, substitutions, context, opts)

                if (resolved !== element) {
                  replacements.push(() => { value[idx] = resolved })
                }
              }
            })
          } else if (value && types.isExpression(value)) {
            const resolved = substitute_babel_expression(value, substitutions, context, opts)

            if (resolved !== value) {
              replacements.push(() => { (node as any)[key] = resolved })
            }
          }
        }
      })

      for (const apply of replacements) {
        apply()
      }
    } else {
      cloned_node.body = substitute_babel_expression(cloned_node.body, new Map(), context, opts)
    }

    context.compile(cloned_node)

    return types.cloneNode(cloned_node, true)
  } catch (error) {
    if (can_cache) {
      EXPANDED_CACHE.delete(entry.node)
    }

    throw error
  }
}

function resolve_expression_node(node: RawExpressionNode, context: Phase0301Context): RawExpressionNode {
  const lexical_scope = context.lexical_scope ?? {
    parent: null,
    helpers: new Map(),
    components: new Map(),
  }

  const resolved_expr = substitute_babel_expression(
    node.expression,
    context.substitutions,
    context,
    { scope: lexical_scope, seen: new Set() }
  )

  // Компилируем вложенные $(...) прямо внутри inline-обработчиков событий и <let>
  const wrapper = types.expressionStatement(resolved_expr)
  context.compile(wrapper)

  return {
    id: context.ids.next(),
    kind: 'expression',
    expression: wrapper.expression,
  }
}

function resolve_hir_node(node: HIRNode, context: Phase0301Context): HIRNode {
  if (node.kind === 'expression') {
    if (types.isIdentifier(node.expression)) {
      const direct = context.substitutions.get(node.expression.name)

      if (direct !== undefined) {
        return direct
      }
    }

    return resolve_expression_node(node, context)
  }

  return node
}

function resolve_expression_record(record: Readonly<Record<string, RawExpressionNode>>, context: Phase0301Context): Record<string, RawExpressionNode> {
  const result: Record<string, RawExpressionNode> = {}

  for (const [key, expression] of Object.entries(record)) {
    result[key] = resolve_expression_node(expression, context)
  }

  return result
}

const expand = (list: readonly DesugaringNode[], ctx: Phase0301Context): DesugaringNode[] => {
  return list.flatMap(entry => {
    if (entry.kind === 'local-scope') {
      return expand(entry.body, { ...ctx, substitutions: new Map(ctx.substitutions).set(entry.name, resolve_hir_node(entry.initializer, ctx)) })
    }

    return [ctx.visit_single(entry, ctx)]
  })
}

const inline_static_text: Step<DesugaringNode, StaticText, Phase0301Context> = pipe(
  guard(is_static_text),
  (node, context): StaticText => ({
    id: context.substitutions.size > 0 ? context.ids.next() : node.id,
    kind: 'static-text',
    value: node.value
  })
)

const inline_dynamic_text: Step<DesugaringNode, DesugaringNode, Phase0301Context> = pipe(
  guard(is_dynamic_text),
  (node, context) => {
    if (types.isIdentifier(node.value.expression)) {
      const direct = context.substitutions.get(node.value.expression.name)

      if (direct !== undefined) {
        if (direct.kind === 'text') {
          return {
            id: context.ids.next(),
            kind: 'static-text',
            value: direct.text
          } satisfies StaticText
        }

        if (direct.kind === 'expression') {
          return {
            id: context.ids.next(),
            kind: 'dynamic-text',
            value: direct,
            dirty_mask: node.dirty_mask
          } satisfies DynamicText
        }

        if (direct.kind === 'element') {
          return context.visit_single(context.desugar_single(direct), context)
        }
      }
    }

    if (types.isExpression(node.value.expression)) {
      return {
        id: context.substitutions.size > 0 ? context.ids.next() : node.id,
        kind: 'dynamic-text',
        value: resolve_expression_node(node.value, context),
        dirty_mask: node.dirty_mask
      } satisfies DynamicText
    }

    return context.visit_single(context.desugar_single(node.value), context)
  }
)

const inline_static_element: Step<DesugaringNode, StaticElement, Phase0301Context> = pipe(
  guard(is_static_element),
  (node, context): StaticElement => ({
    id: context.substitutions.size > 0 ? context.ids.next() : node.id,
    kind: 'static-element',
    tag: node.tag,
    static_attributes: node.static_attributes,
    children: context.visit_many(node.children, context)
  })
)

const inline_dynamic_element: Step<DesugaringNode, DynamicElement, Phase0301Context> = pipe(
  guard(is_dynamic_element),
  (node, context): DynamicElement => {
    const events: Record<string, DesugaredEvent> = {}

    for (const [key, event] of Object.entries(node.events)) {
      events[key] = {
        handler: resolve_expression_node(event.handler, context),
        payload: event.payload !== undefined ? resolve_expression_node(event.payload, context) : undefined
      }
    }

    return {
      id: context.substitutions.size > 0 ? context.ids.next() : node.id,
      kind: 'dynamic-element',
      tag: node.tag,
      static_attributes: node.static_attributes,
      dynamic_attributes: resolve_expression_record(node.dynamic_attributes, context),
      children: context.visit_many(node.children, context),
      events
    }
  }
)

const inline_soa_loop: Step<DesugaringNode, SoALoop, Phase0301Context> = pipe(
  guard(is_soa_loop),
  (node, context): SoALoop => ({
    id: context.substitutions.size > 0 ? context.ids.next() : node.id,
    kind: 'soa-loop',
    boundary: node.boundary,
    source: resolve_expression_node(node.source, context),
    dirty_mask: node.dirty_mask,
    body: context.visit_many(node.body, context)
  })
)

const inline_aos_loop: Step<DesugaringNode, AoSLoop, Phase0301Context> = pipe(
  guard(is_aos_loop),
  (node, context): AoSLoop => ({
    id: context.substitutions.size > 0 ? context.ids.next() : node.id,
    kind: 'aos-loop',
    boundary: node.boundary,
    source: resolve_expression_node(node.source, context),
    dirty_mask: node.dirty_mask,
    body: context.visit_many(node.body, context)
  })
)

const inline_branch_block: Step<DesugaringNode, BranchBlock, Phase0301Context> = pipe(
  guard(is_branch_block),
  (node, context): BranchBlock => ({
    id: context.substitutions.size > 0 ? context.ids.next() : node.id,
    kind: 'branch-block',
    boundary: node.boundary,
    dirty_mask: node.dirty_mask,
    branches: node.branches.map(branch => ({
      ...(branch.condition ? { condition: resolve_expression_node(branch.condition, context) } : {}),
      body: context.visit_many(branch.body, context)
    }))
  })
)

const inline_local_scope: Step<DesugaringNode, DesugaringNode, Phase0301Context> = pipe(
  guard(is_local_scope),
  (node, context) => {
    const resolved_init = resolve_hir_node(node.initializer, context)

    // Локальная переменная <let> перекрывает одноимённый пропс родительского инлайна
    let inner_context = context

    const next_subs = new Map(context.substitutions)

    next_subs.set(node.name, resolved_init)

    inner_context = { ...context, substitutions: next_subs }

    return {
      id: context.substitutions.size > 0 ? context.ids.next() : node.id,
      kind: 'local-scope',
      name: node.name,
      initializer: resolved_init,
      body: context.visit_many(node.body, inner_context)
    }
  }
)

const inline_subroutine_call: Step<DesugaringNode, DesugaringNode, Phase0301Context> = pipe(
  guard(is_subroutine_call),
  (node, context): DesugaringNode => {
    const resolved_args: Record<string, HIRNode> = {}

    for (const [key, value] of Object.entries(node.arguments)) {
      resolved_args[key] = resolve_hir_node(value, context)
    }

    const verdict = context.verdicts.get(node.id)
    const target_body = context.components.get(node.target)

    if (verdict?.is_recursive || target_body === undefined) {
      return {
        id: context.substitutions.size > 0 ? context.ids.next() : node.id,
        kind: 'subroutine-call',
        target: node.target,
        arguments: resolved_args
      } satisfies SubroutineCall
    }

    const next_substitutions = new Map(context.substitutions)

    for (const [prop_name, prop_value] of Object.entries(resolved_args)) {
      next_substitutions.set(prop_name, prop_value)
    }

    const inline_context: Phase0301Context = {
      ...context,
      lexical_scope: context.component_scopes.get(node.target) || context.lexical_scope,
      substitutions: next_substitutions
    }

    return context.visit_single(context.desugar_single(target_body), inline_context)
  }
)

const inline_mount_call: Step<DesugaringNode, MountCall, Phase0301Context> = pipe(
  guard(is_mount_call),
  (node, context): MountCall => ({
    id: context.substitutions.size > 0 ? context.ids.next() : node.id,
    kind: 'mount-call',
    value: resolve_expression_node(node.value, context),
  })
)

const inline_target_boundary: Step<DesugaringNode, DesugaringNode, Phase0301Context> = pipe(
  guard(is_target_boundary),
  (node, context) => {
    return {
      ...node,
      body: node.body.map(node => inline_single(node, context)),
      context_expression: node.context_expression === undefined ? undefined : resolve_expression_node(node.context_expression, context)
    }
  }
)

const inline_single: Step<DesugaringNode, DesugaringNode, Phase0301Context> = choice(
  inline_static_text,
  choice(
    inline_dynamic_text,
    choice(
      inline_static_element,
      choice(
        inline_dynamic_element,
        choice(
          inline_soa_loop,
          choice(
            inline_aos_loop,
            choice(
              inline_branch_block,
              choice(
                inline_local_scope,
                choice(
                  inline_target_boundary,
                  choice(
                    inline_mount_call,
                    inline_subroutine_call
                  )
                )
              )
            )
          )
        )
      )
    )
  )
)

const inline_many = expand

export function inline_components(root: DesugaringNode, base: Phase03Context, { desugar_single, compile, filename }: { filename: string, desugar_single: (node: HIRNode) => DesugaringNode, compile: (root: types.Node) => void }): DesugaringNode {
  const context: Phase0301Context = {
    ...base,
    compile,
    filename,
    substitutions: new Map(),
    desugared_components: new Map(),
    desugar_single,
    visit_single: (node, ctx) => inline_single(node, ctx)!,
    visit_many: (nodes, ctx) => inline_many(nodes, ctx) || []
  }

  for (const [name, definition] of [...base.desugared_components]) {
    const component_context: Phase0301Context = {
      ...context,
      lexical_scope: context.component_scopes.get(name) ?? context.lexical_scope,
    }

    base.desugared_components.set(name, inline_single(definition, component_context)!)
  }

  return inline_single(root as DesugaringNode, context)!
}