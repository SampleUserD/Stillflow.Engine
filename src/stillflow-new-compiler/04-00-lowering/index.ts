import { types } from '@babel/core'

import {
  DesugaringNode,
  StaticText,
  DynamicText,
  StaticElement,
  DynamicElement,
  SoALoop,
  AoSLoop,
  BranchBlock,
  LocalScope,
  SubroutineCall,
  HIRNode,
  Step,
  pipe,
  choice,
  iterate,
  guard,
  RegId,
  Phase04Context,
  ProgramBuilder,
  ExpressionNode
} from '@/stillflow-new-compiler/00-00-shared'
import { ProgramModule } from '@/stillflow-new-compiler/00-00-shared/types'
import { substitute_babel_expression } from '@/stillflow-new-compiler/03-01-inlining'
import { extract_references_from_expression } from '@/stillflow-new-compiler/02-01-analysis/extract-refs'

const DELEGATABLE_EVENTS = new Set([
  'click', 'dblclick', 'input', 'change', 'keydown', 'keyup',
  'mousedown', 'mouseup', 'pointerdown', 'pointerup'
])

export interface SoAColumnMeta {
  readonly kind: 'text' | 'attr'
  readonly attr_name?: string
  readonly expr_id: number
  readonly dirty_mask: number
  readonly is_root: boolean
}

export interface SoAListEventMeta {
  readonly event_name: string
  readonly prop_name: string
  readonly handler_expr_id: number
  readonly target_reg: RegId
  readonly reindex_i_expr_id: number | null
  readonly reindex_j_expr_id: number | null
  readonly reindex_k_expr_id: number | null
  readonly patch_arg_expr_id: number | null
}

// 1. Предикаты для комбинаторов
const is_static_text = (n: DesugaringNode): n is StaticText => n.kind === 'static-text'
const is_dynamic_text = (n: DesugaringNode): n is DynamicText => n.kind === 'dynamic-text'
const is_static_element = (n: DesugaringNode): n is StaticElement => n.kind === 'static-element'
const is_dynamic_element = (n: DesugaringNode): n is DynamicElement => n.kind === 'dynamic-element'
const is_soa_loop = (n: DesugaringNode): n is SoALoop => n.kind === 'soa-loop'
const is_aos_loop = (n: DesugaringNode): n is AoSLoop => n.kind === 'aos-loop'
const is_branch_block = (n: DesugaringNode): n is BranchBlock => n.kind === 'branch-block'
const is_local_scope = (n: DesugaringNode): n is LocalScope => n.kind === 'local-scope'
const is_subroutine_call = (n: DesugaringNode): n is SubroutineCall => n.kind === 'subroutine-call'

function can_clone_desugared(node: DesugaringNode): boolean {
  if (node.kind === 'static-text' || node.kind === 'dynamic-text') {
    return true
  }

  if (node.kind === 'static-element' || node.kind === 'dynamic-element') {
    return node.children.every(can_clone_desugared)
  }

  return false // soa-loop, aos-loop, branch-block, local-scope, subroutine-call
}

const is_cloneable = <T extends DesugaringNode>(step: Step<T, RegId | null, Phase04Context>): Step<T, RegId | null, Phase04Context> =>
  (node, ctx) => (can_clone_desugared(node) ? step(node, ctx) : null)

function attach_register(reg: RegId, ctx: Phase04Context): RegId {
  if (ctx.parent_reg !== null) {
    ctx.subprogram.emit_mount({ op: 'APPEND', parent: ctx.parent_reg, child: reg })
  } else {
    ctx.subprogram.emit_mount({ op: 'INSERT_ROOT', parent: -1 as RegId, instruction_register: reg })
  }

  return reg
}

interface DynamicBinding {
  readonly path: readonly number[]
  readonly node: DynamicText | DynamicElement
}

function serialize_cloneable_tree(node: DesugaringNode): { html: string, bindings: DynamicBinding[] } {
  const bindings: DynamicBinding[] = []

  const visit_node = (node: DesugaringNode, path: readonly number[], children: readonly DesugaringNode[]): string => {
    if (node.kind === 'static-text') {
      return node.value
    }

    if (node.kind === 'dynamic-text') {
      if (children.length <= 1) {
        bindings.push({ path, node })
        return ' '
      } else {
        const text_path = [...path.slice(0, -1), path[path.length - 1] + 1]
        bindings.push({ path: text_path, node })

        return '<!----> <!---->'
      }
    }

    if (node.kind === 'static-element' || node.kind === 'dynamic-element') {
      let serialized_attributes = String()

      for (const [key, value] of Object.entries(node.static_attributes)) {
        serialized_attributes += ` ${key}="${value.replace(/"/g, '&quot;')}"`
      }

      if (node.kind === 'dynamic-element') {
        bindings.push({ path, node })
      }

      let inner_html = String()
      let dom_index = 0

      for (let index = 0; index < node.children.length; index++) {
        const child = node.children[index]

        inner_html += visit_node(child, [...path, dom_index], node.children)

        if (child.kind === 'dynamic-text') {
          const COMMENT_TEXT_COMMENT = 3
          const ONLY_TEXT = 1

          if (node.children.length <= 1) {
            dom_index += ONLY_TEXT
          } else {
            dom_index += COMMENT_TEXT_COMMENT
          }
        } else {
          dom_index += 1
        }
      }

      return `<${node.tag}${serialized_attributes}>${inner_html}</${node.tag}>`
    }

    return String()
  }

  if (node.kind === 'static-element' || node.kind === 'dynamic-element') {
    return {
      html: visit_node(node, [], node.children),
      bindings
    }
  }

  if (node.kind === 'dynamic-text' || node.kind === 'static-text') {
    return {
      html: visit_node(node, [], []),
      bindings
    }
  }

  return {
    html: String(),
    bindings
  }
}

function rebind_index_expression(expr_node: ExpressionNode, ctx: Phase04Context): number {
  const subs = new Map<string, HIRNode>([
    ['$index', { id: ctx.ids.next(), kind: 'expression', expression: types.identifier('$i') }],
  ])

  const rewritten = substitute_babel_expression(expr_node.expression, subs)

  return ctx.program.register_raw_babel_expression(rewritten)
}

function rebind_index_variable(expr: types.Expression, from_var: string, to_var: string, ctx: Phase04Context): number {
  const subs = new Map<string, HIRNode>([
    [from_var, { id: ctx.ids.next(), kind: 'expression', expression: types.identifier(to_var) }],
  ])

  return ctx.program.register_raw_babel_expression(substitute_babel_expression(expr, subs))
}

// 4. Клонируемое поддерево: CLONE_TEMPLATE + CHILD_AT + привязка динамики
const lower_cloneable: Step<DesugaringNode, RegId | null, Phase04Context> = is_cloneable(
  (node, ctx) => {
    const { html, bindings } = serialize_cloneable_tree(node)
    const template_id = ctx.program.register_template(html)
    const root_reg = ctx.subprogram.alloc_reg()

    ctx.subprogram.emit_mount({ op: 'CLONE_TEMPLATE', destination: root_reg, template_id })

    for (const binding of bindings) {
      let target_reg = root_reg

      if (binding.path.length > 0) {
        target_reg = ctx.subprogram.alloc_reg()
        ctx.subprogram.emit_mount({
          op: 'CHILD_AT',
          dst: target_reg,
          src: root_reg,
          index_path: binding.path,
        })
      }

      if (binding.node.kind === 'dynamic-text') {
        const expr_id = ctx.program.register_expression(binding.node.value)
        ctx.subprogram.emit_mount({ op: 'SET_TEXT', target: target_reg, expr_id })
        ctx.subprogram.emit_guarded_patch(binding.node.dirty_mask, [
          { op: 'PATCH_TEXT', target: target_reg, expr_id },
        ])
      } else {
        bind_dynamic_element_props(target_reg, binding.node, ctx)
      }
    }

    return attach_register(root_reg, ctx)
  }
)

// Общий хелпер для динамических атрибутов и событий элемента
function bind_dynamic_element_props(target: RegId, el: DynamicElement, ctx: Phase04Context): void {
  const verdict = ctx.program.tables.verdicts.get(el.id)
  const mask = verdict?.dirty_mask ?? 0

  for (const [name, expr_node] of Object.entries(el.dynamic_attributes)) {
    const expr_id = ctx.program.register_expression(expr_node)

    ctx.subprogram.emit_mount({ op: 'SET_DYN_ATTR', target, name, expr_id })
    ctx.subprogram.emit_guarded_patch(mask, [{ op: 'PATCH_ATTR', target, name, expr_id }])
  }

  for (const [event_name, handler_node] of Object.entries(el.events)) {
    const handler_expr_id = ctx.program.register_expression(handler_node)

    ctx.subprogram.emit_mount({
      op: 'BIND_EVENT',
      target,
      event_name,
      handler_expr_id,
      delegated: DELEGATABLE_EVENTS.has(event_name),
    })
  }
}

// 5. Императивные шаги для текста и элементов (когда is_cloneable === false)
const lower_static_text: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_static_text),
  (node, ctx) => {
    const dst = ctx.subprogram.alloc_reg()
    ctx.subprogram.emit_mount({ op: 'CREATE_STATIC_TEXT', dst, text: node.value })

    return attach_register(dst, ctx)
  }
)

const lower_dynamic_text: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_dynamic_text),
  (node, ctx) => {
    const dst = ctx.subprogram.alloc_reg()
    const expr_id = ctx.program.register_expression(node.value)

    ctx.subprogram.emit_mount({ op: 'CREATE_DYN_TEXT', dst, expr_id })
    ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
      { op: 'PATCH_TEXT', target: dst, expr_id },
    ])

    return attach_register(dst, ctx)
  }
)

const lower_static_element: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_static_element),
  (node, ctx) => {
    const dst = ctx.subprogram.alloc_reg()
    ctx.subprogram.emit_mount({ op: 'CREATE_EL', dst, tag: node.tag })

    for (const [name, value] of Object.entries(node.static_attributes)) {
      ctx.subprogram.emit_mount({ op: 'SET_STATIC_ATTR', target: dst, name, value })
    }

    const register = attach_register(dst, ctx)

    lower_many(node.children, { ...ctx, parent_reg: dst })

    return register
  }
)

const lower_dynamic_element: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_dynamic_element),
  (node, ctx) => {
    const dst = ctx.subprogram.alloc_reg()
    ctx.subprogram.emit_mount({ op: 'CREATE_EL', dst, tag: node.tag })

    for (const [name, value] of Object.entries(node.static_attributes)) {
      ctx.subprogram.emit_mount({ op: 'SET_STATIC_ATTR', target: dst, name, value })
    }

    const register = attach_register(dst, ctx)

    bind_dynamic_element_props(dst, node, ctx)
    lower_many(node.children, { ...ctx, parent_reg: dst })

    return register
  }
)

// 6. Хелперы для границ (exclusive vs anchored) и компиляции дочерних подпрограмм
function resolve_boundary(boundary: 'container' | 'anchor', ctx: Phase04Context): { readonly mode: 'exclusive' | 'anchored'; readonly anchor: RegId } {
  if (boundary === 'container' && ctx.parent_reg !== null) {
    return {
      mode: 'exclusive',
      anchor: ctx.parent_reg
    }
  }

  const anchor = ctx.subprogram.alloc_reg()

  ctx.subprogram.emit_mount({ op: 'CREATE_ANCHOR', dst: anchor })

  attach_register(anchor, ctx)

  return { mode: 'anchored', anchor }
}

function compile_child_subprogram(kind: 'for_item' | 'if_branch', body: readonly DesugaringNode[], ctx: Phase04Context): number {
  const child_sp = ctx.program.create_subprogram(kind, ctx.subprogram.id)

  if (kind === 'for_item') {
    child_sp.set_param_names(['$it', '$index'])
  }

  lower_many(body, { ...ctx, subprogram: child_sp, parent_reg: null })

  return child_sp.id
}

// 7. Шаги для циклов, ветвлений, локальных переменных и рекурсивных компонентов
const lower_loop = <T extends SoALoop | AoSLoop>(
  pred: (n: DesugaringNode) => n is T
): Step<DesugaringNode, RegId | null, Phase04Context> =>
  pipe(guard(pred), (node, ctx) => {
    const { mode, anchor } = resolve_boundary(node.boundary, ctx)
    const collection_expr_id = ctx.program.register_expression(node.source)
    const item_program_id = compile_child_subprogram('for_item', node.body, ctx)

    ctx.subprogram.emit_mount({
      op: 'MOUNT_FOR',
      mode,
      anchor,
      collection_expr_id,
      item_program_id,
    })
    ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
      { op: 'PATCH_FOR', mode, anchor, collection_expr_id, item_program_id },
    ])

    return anchor
  })

const lower_aos_loop = lower_loop(is_aos_loop)

const lower_branch_block: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_branch_block),
  (node, ctx) => {
    const { mode, anchor } = resolve_boundary(node.boundary, ctx)
    const branches = node.branches.map(branch => {
      return {
        condition_expr_id: branch.condition ? ctx.program.register_expression(branch.condition) : null,
        branch_program_id: compile_child_subprogram('if_branch', branch.body, ctx),
      }
    })

    ctx.subprogram.emit_mount({ op: 'MOUNT_IF', mode, anchor, branches })
    ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
      { op: 'PATCH_IF', mode, anchor, branches },
    ])

    return anchor
  }
)

const lower_local_scope: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_local_scope),
  (node, ctx) => {
    const init_expr =
      node.initializer.kind === 'expression'
        ? node.initializer.expression
        : types.stringLiteral(node.initializer.kind === 'text' ? node.initializer.text : '')
    const expr_id = ctx.program.register_raw_babel_expression(init_expr)
    const mask = ctx.program.tables.verdicts.get(node.id)?.dirty_mask ?? 0

    ctx.subprogram.add_local(node.name, expr_id, mask)

    lower_many(node.body, ctx)

    return null
  }
)

const lower_subroutine_call: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_subroutine_call),
  (node, ctx) => {
    let target_sp_id = ctx.program.get_recursive_sp(node.target)

    if (target_sp_id === undefined) {
      const target_hir = ctx.components.get(node.target)

      if (target_hir === undefined) {
        return null
      }

      const target_sp = ctx.program.create_subprogram('recursive_component', ctx.subprogram.id)
      target_sp.set_param_names(Object.keys(node.arguments))

      target_sp_id = target_sp.id
      ctx.program.register_recursive_sp(node.target, target_sp_id)

      const desugared = ctx.desugar_single(target_hir)

      lower_single(desugared, { ...ctx, subprogram: target_sp, parent_reg: null })
    }

    const props = Object.entries(node.arguments).map(([k, v]) =>
      types.objectProperty(
        types.identifier(k),
        v.kind === 'expression'
          ? v.expression
          : types.stringLiteral(v.kind === 'text' ? v.text : '')
      )
    )

    const arg_exprs = Object.values(node.arguments).map((v) =>
      v.kind === 'expression'
        ? v.expression
        : types.stringLiteral(v.kind === 'text' ? v.text : '')
    )

    const props_expr_id = arg_exprs.length > 0
      ? ctx.program.register_raw_babel_expression(
        arg_exprs.length === 1 ? arg_exprs[0] : types.sequenceExpression(arg_exprs)
      )
      : -1

    const dst = ctx.subprogram.alloc_reg()
    const mask = ctx.program.tables.verdicts.get(node.id)?.dirty_mask ?? 0

    ctx.subprogram.emit_mount({
      op: 'MOUNT_COMPONENT',
      dst,
      program_id: target_sp_id,
      props_expr_id,
    })
    ctx.subprogram.emit_guarded_patch(mask, [
      { op: 'PATCH_COMPONENT', instruction_register: dst, program_id: target_sp_id, props_expr_id },
    ])

    return dst
  }
)

const lower_soa_loop: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_soa_loop),
  (node, ctx) => {
    const { mode, anchor } = resolve_boundary(node.boundary, ctx)
    const collection_expr_id = ctx.program.register_expression(node.source)

    // Если тело SoA-цикла не одиночный клонируемый корень — откатываемся на AoS-подпрограмму
    if (node.body.length !== 1 || !can_clone_desugared(node.body[0])) {
      const item_program_id = compile_child_subprogram('for_item', node.body, ctx)

      ctx.subprogram.emit_mount({ op: 'MOUNT_FOR', mode, anchor, collection_expr_id, item_program_id })
      ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
        { op: 'PATCH_FOR', mode, anchor, collection_expr_id, item_program_id },
      ])

      return anchor
    }

    const driver_sp = ctx.program.create_subprogram('soa_driver' as any, ctx.subprogram.id)
    const { html, bindings } = serialize_cloneable_tree(node.body[0])
    const template_id = ctx.program.register_template(html)
    const root_reg = driver_sp.alloc_reg()

    driver_sp.emit_mount({ op: 'CLONE_TEMPLATE', destination: root_reg, template_id })

    const columns: SoAColumnMeta[] = []
    const list_events: SoAListEventMeta[] = []
    const masks: Record<string, number> = {}
    const col_regs: RegId[] = []

    let event_slot = 0

    for (const binding of bindings) {
      let target_reg = root_reg

      if (binding.path.length > 0) {
        target_reg = driver_sp.alloc_reg()

        driver_sp.emit_mount({ op: 'CHILD_AT', dst: target_reg, src: root_reg, index_path: binding.path })
      }

      if (binding.node.kind === 'dynamic-text') {
        const mount_expr_id = ctx.program.register_expression(binding.node.value)
        const patch_expr_id = rebind_index_expression(binding.node.value, ctx)

        driver_sp.emit_mount({ op: 'SET_TEXT', target: target_reg, expr_id: mount_expr_id })

        for (const ref of extract_references_from_expression(binding.node.value.expression)) {
          if (ref.startsWith('$it.')) {
            masks[ref.slice(4)] = binding.node.dirty_mask
          }
        }

        col_regs.push(target_reg)

        columns.push({ kind: 'text', expr_id: patch_expr_id, dirty_mask: binding.node.dirty_mask, is_root: target_reg === root_reg })
      } else {
        const mask = ctx.program.tables.verdicts.get(binding.node.id)?.dirty_mask ?? 0

        for (const [name, expr_node] of Object.entries(binding.node.dynamic_attributes)) {
          const mount_expr_id = ctx.program.register_expression(expr_node)
          const patch_expr_id = rebind_index_expression(expr_node, ctx)

          driver_sp.emit_mount({ op: 'SET_DYN_ATTR', target: target_reg, name, expr_id: mount_expr_id })

          let attr_mask = 0

          for (const ref of extract_references_from_expression(expr_node.expression)) {
            const path = ref.startsWith('$it.') ? ref.slice(4) : ref
            const bit = ctx.bitmask_trie.get_invalidation_mask(path.split('.'))

            if (bit > 0) {
              attr_mask |= bit
            }

            if (ref.startsWith('$it.')) {
              masks[ref.slice(4)] = attr_mask
            }
          }

          col_regs.push(target_reg)

          columns.push({ kind: 'attr', attr_name: name, expr_id: patch_expr_id, dirty_mask: attr_mask, is_root: target_reg === root_reg })
        }

        for (const [raw_name, handler_node] of Object.entries(binding.node.events)) {
          const event_name = raw_name.toLowerCase()

          const handler_expr_id = ctx.program.register_expression(handler_node)
          const prop_name = `__sf_${event_name}_${event_slot++}`

          let reindex_i_expr_id: number | null = null
          let reindex_j_expr_id: number | null = null
          let reindex_k_expr_id: number | null = null
          let patch_arg_expr_id: number | null = null

          if (types.isArrayExpression(handler_node.expression) && handler_node.expression.elements.length >= 2) {
            const arg = handler_node.expression.elements[1]

            if (arg && types.isExpression(arg)) {
              const refs = extract_references_from_expression(arg)

              if (refs.includes('$index')) {
                reindex_i_expr_id = rebind_index_variable(arg, '$index', 'i', ctx)
                reindex_j_expr_id = rebind_index_variable(arg, '$index', 'j', ctx)
                reindex_k_expr_id = rebind_index_variable(arg, '$index', 'k', ctx)
              } else if (refs.some((r) => r === '$it' || r.startsWith('$it.'))) {
                patch_arg_expr_id = ctx.program.register_raw_babel_expression(arg)
              }
            }
          }

          list_events.push({
            event_name,
            prop_name,
            handler_expr_id,
            target_reg,
            reindex_i_expr_id,
            reindex_j_expr_id,
            reindex_k_expr_id,
            patch_arg_expr_id,
          })
        }
      }
    }

    // Сохраняем SoA-метаданные прямо на объекте подпрограммы для 05-00-codegen
    driver_sp.set_soa_meta({ root_reg, col_regs, columns, list_events, masks })

    ctx.subprogram.emit_mount({ op: 'MOUNT_FOR', mode, anchor, collection_expr_id, item_program_id: driver_sp.id })
    // Регистрируем __delegate_list один раз на контейнере списка
    for (const ev of list_events) {
      ctx.subprogram.emit_mount({
        op: 'BIND_EVENT',
        target: anchor,
        event_name: ev.event_name,
        handler_expr_id: -1,
        delegated: true,
        list_prop: ev.prop_name,
      } as any)
    }

    ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
      { op: 'PATCH_FOR', mode, anchor, collection_expr_id, item_program_id: driver_sp.id },
    ])

    return anchor
  }
)

// 8. Единая композиция комбинаторов и точка входа фазы
const lower_single: Step<DesugaringNode, RegId | null, Phase04Context> = choice(
  lower_cloneable,
  choice(
    lower_static_text,
    choice(
      lower_dynamic_text,
      choice(
        lower_static_element,
        choice(
          lower_dynamic_element,
          choice(
            lower_soa_loop,
            choice(lower_aos_loop, choice(lower_branch_block, choice(lower_local_scope, lower_subroutine_call)))
          )
        )
      )
    )
  )
)

const lower_many = iterate(lower_single)

export function lower_to_program(root: DesugaringNode, base: Omit<Phase04Context, 'program' | 'subprogram' | 'parent_reg'>): ProgramModule {
  const components = new Map<string, DesugaringNode>()

  for (const [name, definition] of base.components) {
    components.set(name, base.desugar_single(definition))
  }

  const program = new ProgramBuilder(base, components)
  const entry = program.create_subprogram('root', null)

  lower_single(root, { ...base, program, subprogram: entry, parent_reg: null })

  return program.build(entry.id)
}
