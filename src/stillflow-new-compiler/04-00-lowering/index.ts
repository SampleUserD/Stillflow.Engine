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
  ExpressionNode,
  MountCall,
  HoistingScope
} from '@/stillflow-new-compiler/00-00-shared'
import { NavStep, ProgramModule } from '@/stillflow-new-compiler/00-00-shared/types'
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
  readonly payload_expr_id: number
  readonly target_reg: RegId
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
const is_mount_call = (n: DesugaringNode): n is MountCall => n.kind === 'mount-call'
const is_hoisting_scope = (n: DesugaringNode): n is HoistingScope => n.kind === 'hoisting-scope'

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

  ctx.subprogram.emit_unmount({ op: 'REMOVE_NODE', target: reg })

  return reg
}

interface DynamicBinding {
  readonly path: readonly number[]
  readonly node: DynamicText | DynamicElement
}

function serialize_cloneable_tree(node: DesugaringNode): { html: string, bindings: DynamicBinding[], sibling_counts: ReadonlyMap<string, number> } {
  const bindings: DynamicBinding[] = []
  const sibling_counts = new Map<string, number>()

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

      sibling_counts.set(path.join('.'), dom_index)

      return `<${node.tag}${serialized_attributes}>${inner_html}</${node.tag}>`
    }

    return String()
  }

  if (node.kind === 'static-element' || node.kind === 'dynamic-element') {
    return {
      html: visit_node(node, [], node.children),
      bindings,
      sibling_counts
    }
  }

  if (node.kind === 'dynamic-text' || node.kind === 'static-text') {
    return {
      html: visit_node(node, [], []),
      bindings,
      sibling_counts
    }
  }

  return {
    html: String(),
    bindings,
    sibling_counts
  }
}

function rebind_index_expression(expr_node: ExpressionNode, ctx: Phase04Context): number {
  const subs = new Map<string, HIRNode>([
    ['$index', { id: ctx.ids.next(), kind: 'expression', expression: types.identifier('$i') }],
  ])

  const rewritten = substitute_babel_expression(expr_node.expression, subs, ctx as any)

  return ctx.program.register_raw_babel_expression(rewritten)
}

// В 04-00-lowering.ts

// Расширяем CHILD_AT в типах (или добавляем поле nav?: NavStep)
// Если nav не задан — работает старый код, если задан — генерируем оптимальный шаг.
function build_and_emit_trie(
  root_reg: RegId,
  bindings: readonly DynamicBinding[],
  sibling_counts: ReadonlyMap<string, number>,
  emit_child_at: (register: RegId, base: RegId, steps: NavStep[]) => void,
  alloc_reg: () => RegId
): Map<DynamicBinding, RegId> {
  interface Node {
    dom_index: number
    parent_path_key: string
    bindings: DynamicBinding[]
    children: Map<number, Node>
  }

  const root: Node = { dom_index: 0, parent_path_key: '', bindings: [], children: new Map() }

  // 1. Собираем Trie из путей всех биндингов
  for (const b of bindings) {
    let curr = root
    for (let i = 0; i < b.path.length; i++) {
      const idx = b.path[i]
      let next = curr.children.get(idx)
      if (!next) {
        next = {
          dom_index: idx,
          parent_path_key: b.path.slice(0, i).join('.'),
          bindings: [],
          children: new Map(),
        }
        curr.children.set(idx, next)
      }
      curr = next
    }
    curr.bindings.push(b)
  }

  const result = new Map<DynamicBinding, RegId>()

  // 2. Обходим Trie в глубину и эмитим оптимальные шаги
  const traverse = (node: Node, base_reg: RegId, pending_steps: NavStep[]) => {
    const is_target = node.bindings.length > 0
    const is_branch = node.children.size > 1
    let current_reg = base_reg
    let next_pending = pending_steps

    // Материализуем регистр только если узел нужен как цель или как точка ветвления
    if ((is_target || is_branch) && pending_steps.length > 0) {
      current_reg = alloc_reg()
      emit_child_at(current_reg, base_reg, pending_steps)
      next_pending = []
    }

    for (const b of node.bindings) {
      result.set(b, current_reg)
    }

    if (node.children.size === 0) {
      return current_reg
    }

    const sorted = Array.from(node.children.values()).sort((a, b) => a.dom_index - b.dom_index)
    const total = sibling_counts.get(sorted[0].parent_path_key) ?? (sorted[sorted.length - 1].dom_index + 1)

    let prev_idx = -1
    let prev_reg: RegId | null = null

    for (const child of sorted) {
      const idx = child.dom_index
      const cost_start = idx + 1
      const cost_end = total - idx
      // Шаг от соседа возможен только если сосед был материализован в регистр (next_pending пуст)
      const cost_prev = prev_reg !== null ? idx - prev_idx : Infinity
      const min_cost = Math.min(cost_start, cost_end, cost_prev)

      let child_reg: RegId

      if (min_cost === cost_prev && prev_reg !== null) {
        child_reg = traverse(child, prev_reg, [{ direction: 'next', count: idx - prev_idx }])
      } else if (min_cost === cost_start) {
        child_reg = traverse(child, current_reg, [...next_pending, { direction: 'first', count: idx }])
      } else {
        child_reg = traverse(child, current_reg, [...next_pending, { direction: 'last', count: total - 1 - idx }])
      }

      // Запоминаем соседа как опорный якорь, только если он сам стал регистром
      if (child.bindings.length > 0 || child.children.size > 1) {
        prev_idx = idx
        // Находим выделенный для child регистр (можно вернуть его из traverse)
        prev_reg = child_reg
      }
    }

    return current_reg
  }

  traverse(root, root_reg, [])

  return result
}

// 4. Клонируемое поддерево: CLONE_TEMPLATE + CHILD_AT + привязка динамики
const lower_cloneable: Step<DesugaringNode, RegId | null, Phase04Context> = is_cloneable(
  (node, ctx) => {
    const { html, bindings, sibling_counts } = serialize_cloneable_tree(node)
    const template_id = ctx.program.register_template(html)
    const root_reg = ctx.subprogram.alloc_reg()

    ctx.subprogram.emit_mount({ op: 'CLONE_TEMPLATE', destination: root_reg, template_id })

    const reg_map = build_and_emit_trie(
      root_reg,
      bindings,
      sibling_counts,
      (dst, src, steps) => ctx.subprogram.emit_mount({ op: 'CHILD_AT', dst, src, steps }),
      () => ctx.subprogram.alloc_reg()
    )

    for (const binding of bindings) {
      let target_reg = reg_map.get(binding) || root_reg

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
    const handler_expr_id = ctx.program.register_expression(handler_node.handler)

    const operation = {
      op: 'BIND_EVENT' as const,
      target,
      event_name,
      handler_expr_id,
      payload_expr_id: undefined,
      delegated: DELEGATABLE_EVENTS.has(event_name),
    }

    if (handler_node.payload !== undefined) {
      const payload_expr_id = ctx.program.register_expression(handler_node.payload)

      operation.payload_expr_id = payload_expr_id
    }

    ctx.subprogram.emit_mount(operation)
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
    ctx.subprogram.emit_unmount({ op: 'CLEAR_FLOW', mode, anchor })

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
    ctx.subprogram.emit_unmount({ op: 'CLEAR_FLOW', mode, anchor })

    return anchor
  }
)

const lower_local_scope: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_local_scope),
  (node, ctx) => {
    lower_many(node.body, ctx)
    return null
  }
)

const lower_hoisting_scope: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_hoisting_scope),
  (node, context) => {
    context.subprogram.add_hoisted(
      node.bindings.map(binding => {
        return {
          name: binding.name,
          initializer: context.program.register_expression(binding.initializer)
        }
      })
    )

    lower_many(node.body, context)

    return null
  }
)

const lower_subroutine_call: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_subroutine_call),
  (node, ctx) => {
    let target_sp_id = ctx.program.get_recursive_sp(node.target)

    if (target_sp_id === undefined) {
      const target_hir = ctx.desugared_components.get(node.target)

      if (target_hir === undefined) {
        return null
      }

      const target_sp = ctx.program.create_subprogram('recursive_component', ctx.subprogram.id)
      target_sp.set_param_names(Object.keys(node.arguments))

      target_sp_id = target_sp.id
      ctx.program.register_recursive_sp(node.target, target_sp_id)

      lower_single(target_hir, { ...ctx, subprogram: target_sp, parent_reg: null })
    }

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
    ctx.subprogram.emit_unmount({ op: 'UNMOUNT_SUB', slot: dst })

    return dst
  }
)

const lower_mount_call: Step<DesugaringNode, RegId | null, Phase04Context> = pipe(
  guard(is_mount_call),
  (node, ctx) => {
    const slot = ctx.subprogram.alloc_reg()
    const { anchor } = resolve_boundary('anchor', ctx)
    const source_id = ctx.program.register_expression(node.value)

    ctx.subprogram.emit_mount({ op: 'MOUNT_CALL', anchor, factory_expr_id: source_id, slot })
    ctx.subprogram.emit_patch({ op: 'PATCH_MOUNT', anchor, factory_expr_id: source_id, slot })
    ctx.subprogram.emit_unmount({ op: 'UNMOUNT_CALL', slot })

    return anchor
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
    const { html, bindings, sibling_counts } = serialize_cloneable_tree(node.body[0])
    const template_id = ctx.program.register_template(html)
    const root_reg = driver_sp.alloc_reg()

    driver_sp.emit_mount({ op: 'CLONE_TEMPLATE', destination: root_reg, template_id })

    const reg_map = build_and_emit_trie(
      root_reg,
      bindings,
      sibling_counts,
      (dst, src, steps) => driver_sp.emit_mount({ op: 'CHILD_AT', dst, src, steps }),
      () => driver_sp.alloc_reg()
    )

    const columns: SoAColumnMeta[] = []
    const list_events: SoAListEventMeta[] = []
    const masks: Record<string, number> = {}
    const col_regs: RegId[] = []

    let event_slot = 0

    for (const binding of bindings) {
      let target_reg = reg_map.get(binding) || root_reg

      if (binding.node.kind === 'dynamic-text') {
        const mount_expr_id = ctx.program.register_expression(binding.node.value)
        const patch_expr_id = rebind_index_expression(binding.node.value, ctx)

        driver_sp.emit_mount({ op: 'SET_TEXT', target: target_reg, expr_id: mount_expr_id })

        for (const ref of extract_references_from_expression(binding.node.value.expression)) {
          const path = ref.startsWith('$it.') ? ref.slice(4) : ref
          const bit = ctx.bitmask_trie.get_invalidation_mask(path.split('.'))

          masks[path] = bit
        }

        col_regs.push(target_reg)

        columns.push({ kind: 'text', expr_id: patch_expr_id, dirty_mask: binding.node.dirty_mask, is_root: target_reg === root_reg })
      } else {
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

          const handler_expr_id = ctx.program.register_expression(handler_node.handler)
          const payload_expr_id = handler_node.payload !== undefined
            ? ctx.program.register_expression(handler_node.payload)
            : undefined

          const prop_name = `__sf_${event_name}_${event_slot++}`

          list_events.push({
            event_name,
            prop_name,
            handler_expr_id,
            payload_expr_id,
            target_reg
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
      })
    }

    ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
      { op: 'PATCH_FOR', mode, anchor, collection_expr_id, item_program_id: driver_sp.id },
    ])
    ctx.subprogram.emit_unmount({ op: 'CLEAR_FLOW', mode, anchor })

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
            choice(
              lower_aos_loop,
              choice(
                lower_branch_block,
                choice(
                  lower_mount_call,
                  choice(
                    lower_hoisting_scope,
                    choice(
                      lower_local_scope,
                      lower_subroutine_call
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
)

const lower_many = iterate(lower_single)

export function lower_to_program(root: DesugaringNode, base: Omit<Phase04Context, 'program' | 'subprogram' | 'parent_reg'>): ProgramModule {
  const program = new ProgramBuilder(base, base.desugared_components)
  const entry = program.create_subprogram('root', null)

  lower_single(root, { ...base, program, subprogram: entry, parent_reg: null })

  return program.build(entry.id)
}
