import {
  Step,
  pipe,
  choice,
  iterate,
  guard,
} from '@/stillflow-new-compiler/00-00-shared'

import type {
  ProgramModule,
  SubProgram,
  MountOp,
  PatchOp,
  RegId,
  UnmountOp,
} from '@/stillflow-new-compiler/00-00-shared/types'
import { SoAColumnMeta, SoAListEventMeta } from '@/stillflow-new-compiler/04-00-lowering'

export interface CodegenOutput {
  readonly templates_init: string
  readonly body: string
  readonly used_helpers: ReadonlySet<string>
}

export interface CodegenStepCtx {
  readonly mod: ProgramModule
  readonly uid: number
  readonly sp: SubProgram
  readonly indent: string
  readonly sp_by_id: ReadonlyMap<number, SubProgram>
  readonly expr: (id: number) => string
  readonly helper: (name: string) => string
  readonly emit_subprogram: (sp: SubProgram, indent: string, is_entry: boolean) => string[]
}

const reg = (id: RegId): string => `_r${id}`
const tpl_var = (uid: number, id: number): string => `__tpl_${uid}_${id}`
const sp_fn = (uid: number, id: number): string => `__sp_${uid}_${id}`

const DIRECT_DOM_PROPS: Record<string, string> = {
  class: 'className',
  classname: 'className',
  for: 'htmlFor',
  htmlfor: 'htmlFor',
  value: 'value',
  checked: 'checked',
  disabled: 'disabled',
  selected: 'selected',
  type: 'type',
  id: 'id',
  href: 'href',
  src: 'src',
  title: 'title',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
}

function emit_prop_assign(target_expr: string, attr_name: string, val_expr: string): string {
  const prop = DIRECT_DOM_PROPS[attr_name.toLowerCase()]

  if (prop !== undefined) {
    return `${target_expr}.${prop} = ${val_expr};`
  }

  return `${target_expr}.setAttribute(${JSON.stringify(attr_name)}, ${val_expr});`
}

// Уровень модуля: запечённые <template>
const emit_module_templates = (mod: ProgramModule, uid: number): string =>
  mod.templates
    .map(
      (html, tpl_id) =>
        `const ${tpl_var(uid, tpl_id)} = /*#__PURE__*/ (() => { const t = document.createElement("template"); t.innerHTML = ${JSON.stringify(html)}; return t.content.firstChild; })();`
    )
    .join('\n')

// Комбинаторы для MountOp -> string[] (строки JS-кода)
const mount_clone: Step<MountOp, string[], CodegenStepCtx> = pipe(
  guard((op): op is Extract<MountOp, { op: 'CLONE_TEMPLATE' }> => op.op === 'CLONE_TEMPLATE'),
  (op, ctx) => [`${ctx.indent}const ${reg(op.destination)} = ${tpl_var(ctx.uid, op.template_id)}.cloneNode(true);`]
)

const mount_child_at: Step<MountOp, string[], CodegenStepCtx> = pipe(
  guard((op): op is Extract<MountOp, { op: 'CHILD_AT' }> => op.op === 'CHILD_AT'),
  (op, ctx) => {
    const chain = op.steps
      .map((s) => {
        if (s.direction === 'first') {
          return `.firstChild${'.nextSibling'.repeat(s.count)}`
        }

        if (s.direction === 'last') {
          return `.lastChild${'.previousSibling'.repeat(s.count)}`
        }

        if (s.direction === 'next') {
          return '.nextSibling'.repeat(s.count)
        }

        return '.previousSibling'.repeat(s.count)
      })
      .join(String())

    return [`${ctx.indent}const ${reg(op.dst)} = ${reg(op.src)}${chain};`]
  }
)

const mount_create_el: Step<MountOp, string[], CodegenStepCtx> = pipe(
  guard((op): op is Extract<MountOp, { op: 'CREATE_EL' }> => op.op === 'CREATE_EL'),
  (op, ctx) => [`${ctx.indent}const ${reg(op.dst)} = document.createElement(${JSON.stringify(op.tag)});`]
)

const mount_texts_and_anchor: Step<MountOp, string[], CodegenStepCtx> = (op, ctx) => {
  switch (op.op) {
    case 'CREATE_STATIC_TEXT':
      return [`${ctx.indent}const ${reg(op.dst)} = document.createTextNode(${JSON.stringify(op.text)});`]
    case 'CREATE_DYN_TEXT':
      return [`${ctx.indent}const ${reg(op.dst)} = document.createTextNode(${ctx.expr(op.expr_id)});`]
    case 'CREATE_ANCHOR':
      return [`${ctx.indent}const ${reg(op.dst)} = document.createComment("");`]
    case 'APPEND':
      return [`${ctx.indent}${reg(op.parent)}.appendChild(${reg(op.child)});`]
    case 'SET_STATIC_ATTR':
      return [emit_prop_assign(reg(op.target), op.name, JSON.stringify(op.value))]
    case 'SET_DYN_ATTR':
      return [emit_prop_assign(reg(op.target), op.name, ctx.expr(op.expr_id))]
    case 'INSERT_ROOT':
      return [`${ctx.indent}$parent.insertBefore(${reg(op.instruction_register)}, $before);`]
    case 'SET_TEXT':
    case 'PATCH_TEXT':
      return [`${ctx.indent}${reg(op.target)}.data = ${ctx.expr(op.expr_id)};`]
    case 'BIND_EVENT':
      if (op.list_prop) {
        return [
          op.payload_expr_id !== undefined ? `${ctx.indent}${reg(op.target)}.${op.list_prop}_argument = ${ctx.expr(op.payload_expr_id)};` : String(),
          `${ctx.indent}${ctx.helper('__delegate_list')}(${reg(op.target)}, ${JSON.stringify(op.event_name)}, ${JSON.stringify(op.list_prop)});`
        ]
      }

      if (op.delegated) {
        return [
          op.payload_expr_id !== undefined ? `${ctx.indent}${reg(op.target)}.__sf_${op.event_name}_argument = ${ctx.expr(op.payload_expr_id)};` : String(),
          `${ctx.indent}${ctx.helper('__delegate')}(${reg(op.target)}, ${JSON.stringify(op.event_name)}, ${ctx.expr(op.handler_expr_id)});`
        ]
      }

      return [`${ctx.indent}${reg(op.target)}.addEventListener(${JSON.stringify(op.event_name)}, ${ctx.expr(op.handler_expr_id)});`]
    default:
      return null
  }
}

const mount_control_flow: Step<MountOp, string[], CodegenStepCtx> = (op, ctx) => {
  if (op.op === 'MOUNT_FOR') {
    const fn = ctx.helper(op.mode === 'exclusive' ? '__mount_for_exclusive' : '__mount_for')

    return [`${ctx.indent}${fn}(${reg(op.anchor)}, ${ctx.expr(op.collection_expr_id)}, ${sp_fn(ctx.uid, op.item_program_id)});`]
  }

  if (op.op === 'MOUNT_IF') {
    const fn = ctx.helper(op.mode === 'exclusive' ? '__mount_if_exclusive' : '__mount_if')
    const branches = op.branches
      .map((b) => `[${b.condition_expr_id !== null ? `() => (${ctx.expr(b.condition_expr_id)})` : 'null'}, ${sp_fn(ctx.uid, b.branch_program_id)}]`)
      .join(', ')

    return [`${ctx.indent}${fn}(${reg(op.anchor)}, [${branches}]);`]
  }

  if (op.op === 'MOUNT_COMPONENT') {
    const before_arg = ctx.sp.parent_id === null ? 'null' : '$before'

    return [`${ctx.indent}const ${reg(op.dst)} = ${sp_fn(ctx.uid, op.program_id)}($parent, ${before_arg}, ${ctx.expr(op.props_expr_id)});`]
  }

  if (op.op === 'MOUNT_CALL') {
    const slot_var = reg(op.slot)
    const fn_var = `${slot_var}_fn`
    const anchor_var = reg(op.anchor)

    return [
      `${ctx.indent}let ${fn_var} = ${ctx.expr(op.factory_expr_id)};`,
      `${ctx.indent}let ${slot_var} = ${fn_var} ? ${fn_var}(${anchor_var}.parentNode, ${anchor_var}) : null;`,
    ]
  }

  return null
}

const emit_unmount_step: Step<UnmountOp, string[], CodegenStepCtx> = (op, ctx) => {
  switch (op.op) {
    case 'REMOVE_NODE':
      return [`${ctx.indent}${reg(op.target)}.remove();`]
    case 'UNMOUNT_CALL':
    case 'UNMOUNT_SUB':
      return [`${ctx.indent}${reg(op.slot)}?.unmount?.();`]
    case 'CLEAR_FLOW':
    // return [`${ctx.indent}${ctx.helper('__unmount_flow')}(${reg(op.anchor)});`]
    default:
      return null
  }
}

const emit_unmount_list = iterate(emit_unmount_step)

const emit_mount_step: Step<MountOp, string[], CodegenStepCtx> = choice(
  mount_clone,
  choice(
    mount_child_at,
    choice(
      mount_create_el,
      choice(
        mount_texts_and_anchor,
        mount_control_flow
      )
    )
  )
)

const emit_mount_list = iterate(emit_mount_step)

// Комбинаторы для одиночных PatchOp -> string[]
const patch_leaf: Step<PatchOp, string[], CodegenStepCtx> = (op, ctx) => {
  switch (op.op) {
    case 'PATCH_TEXT':
      return [`${ctx.indent}${reg(op.target)}.data = ${ctx.expr(op.expr_id)};`]
    case 'PATCH_ATTR':
      return [emit_prop_assign(reg(op.target), op.name, ctx.expr(op.expr_id))]
    case 'PATCH_SPREAD':
      return [`${ctx.indent}${ctx.helper('__patch_spread')}(${reg(op.target)}, ${ctx.expr(op.expr_id)});`]
    case 'PATCH_FOR': {
      const fn = ctx.helper(op.mode === 'exclusive' ? '__patch_for_exclusive' : '__patch_for');

      return [`${ctx.indent}${fn}(${reg(op.anchor)}, ${ctx.expr(op.collection_expr_id)}, ${sp_fn(ctx.uid, op.item_program_id)}, _dirty);`];
    }
    case 'PATCH_IF': {
      const fn = ctx.helper(op.mode === 'exclusive' ? '__patch_if_exclusive' : '__patch_if');
      const branches = op.branches
        .map((b) => `[${b.condition_expr_id !== null ? `() => (${ctx.expr(b.condition_expr_id)})` : 'null'}, ${sp_fn(ctx.uid, b.branch_program_id)}]`)
        .join(', ');

      return [`${ctx.indent}${fn}(${reg(op.anchor)}, [${branches}], _dirty);`]
    }
    case 'PATCH_COMPONENT': {
      return [`${ctx.indent}${reg(op.instruction_register)}(_dirty, ${ctx.expr(op.props_expr_id)});`]
    }
    case 'PATCH_MOUNT': {
      const slot_var = reg(op.slot)
      const fn_var = `${slot_var}_fn`
      const next_var = `${slot_var}_next`
      const anchor_var = reg(op.anchor)

      return [
        `${ctx.indent}const ${next_var} = ${ctx.expr(op.factory_expr_id)};`,
        `${ctx.indent}if (${next_var} !== ${fn_var}) {`,
        `${ctx.indent}  ${slot_var}?.unmount?.();`,
        `${ctx.indent}  ${fn_var} = ${next_var};`,
        `${ctx.indent}  ${slot_var} = ${next_var} ? ${next_var}(${anchor_var}.parentNode, ${anchor_var}) : null;`,
        `${ctx.indent}}`,
      ]
    }
    default:
      return null
  }
}

// Линейный проход по PatchOp с разворачиванием GUARD_DIRTY(mask, skip_count) в блок if
function emit_patch_ops(ops: readonly PatchOp[], ctx: CodegenStepCtx): string[] {
  const out: string[] = []
  let i = 0

  while (i < ops.length) {
    const current = ops[i]

    if (current.op === 'GUARD_DIRTY') {
      const inner_ops = ops.slice(i + 1, i + 1 + current.skip_count)
      const inner_lines = emit_patch_ops(inner_ops, { ...ctx, indent: ctx.indent + '  ' })

      if (inner_lines.length > 0) {
        out.push(`${ctx.indent}if (_dirty & ${current.mask}) {`)
        out.push(...inner_lines)
        out.push(`${ctx.indent}}`)
      }

      i += 1 + current.skip_count
    } else {
      const lines = patch_leaf(current, ctx)

      if (lines !== null) {
        out.push(...lines)
      }

      i += 1
    }
  }

  return out
}

function emit_soa_driver_fn(sp: SubProgram, ctx: Omit<CodegenStepCtx, 'sp'>): string[] {
  const { root_reg, col_regs, columns, list_events } = sp.soa_meta as {
    root_reg: RegId
    col_regs: RegId[]
    columns: SoAColumnMeta[]
    list_events: SoAListEventMeta[]
  }

  const step_ctx: CodegenStepCtx = { ...ctx, sp, indent: ctx.indent + '      ' }
  const non_root_cols = col_regs.map((r, i) => ({ r, i })).filter(({ r }) => r !== root_reg)
  const col_decls = [
    '__roots = []',
    ...non_root_cols.map(({ i }) => `_c${i} = []`),
  ].join(', ')

  const all_arrays = ['__roots', ...non_root_cols.map(({ i }) => `_c${i}`)]

  const lines: string[] = [
    `${ctx.indent}const ${sp_fn(ctx.uid, sp.id)} = (() => {`,
    `${ctx.indent}  const ${col_decls};`,
    `${ctx.indent}  return {`,
    `${ctx.indent}    __soa: true,`,
    `${ctx.indent}    __roots,`,
    `${ctx.indent}    __masks: ${JSON.stringify(sp.soa_meta.masks)},`,
    `${ctx.indent}    create($it, $index) {`,
    ...(emit_mount_list(sp.mount, step_ctx) ?? []),
  ]

  list_events.forEach(ev => {
    lines.push(ev.payload_expr_id !== undefined ? `${ctx.indent}${reg(ev.target_reg)}.${ev.prop_name}_argument = ${ctx.expr(ev.payload_expr_id)};` : String())
    lines.push(`${step_ctx.indent}${reg(ev.target_reg)}.${ev.prop_name} = ${ctx.expr(ev.handler_expr_id)};`)
  })

  lines.push(`${step_ctx.indent}__roots.push(${reg(root_reg)});`)

  for (const { r, i } of non_root_cols) {
    lines.push(`${step_ctx.indent}_c${i}.push(${reg(r)});`)
  }

  lines.push(`${step_ctx.indent}return ${reg(root_reg)};`)
  lines.push(`${ctx.indent}    },`)

  // patch(i, _dirty, $it)
  lines.push(`${ctx.indent}    patch($i, _dirty, $it) {`)

  columns.forEach((col, idx) => {
    const target = col.is_root ? '__roots[$i]' : `_c${idx}[$i]`
    const stmt =
      col.kind === 'text'
        ? `${target}.data = ${ctx.expr(col.expr_id)};`
        : emit_prop_assign(target, col.attr_name!, ctx.expr(col.expr_id))
    lines.push(`${ctx.indent}      if (_dirty & ${col.dirty_mask || -1}) ${stmt}`)
  })

  lines.push(`${ctx.indent}    },`)

  // swap(i, j), remove(i), clear()
  lines.push(`${ctx.indent}    swap(i, j) {`)
  lines.push(`${ctx.indent}      let t;`)

  for (const arr of all_arrays) {
    lines.push(`${ctx.indent}      t = ${arr}[i]; ${arr}[i] = ${arr}[j]; ${arr}[j] = t;`)
  }

  lines.push(`${ctx.indent}    },`)
  lines.push(`${ctx.indent}    remove(i) {`)

  for (const arr of all_arrays) {
    lines.push(`${ctx.indent}      ${arr}.splice(i, 1);`)
  }

  lines.push(`${ctx.indent}    },`)

  lines.push(`${ctx.indent}    patch_range(items, _dirty, start, end) {`)

  columns.forEach((col, idx) => {
    const target = col.is_root ? '__roots[$i]' : `_c${idx}[$i]`
    const stmt =
      col.kind === 'text'
        ? `${target}.data = ${ctx.expr(col.expr_id)};`
        : emit_prop_assign(target, col.attr_name!, ctx.expr(col.expr_id))

    lines.push(`${ctx.indent}      if (_dirty & ${col.dirty_mask || -1}) {`)
    lines.push(`${ctx.indent}        for (let $i = start; $i < end; $i++) {`)
    lines.push(`${ctx.indent}          const $it = items[$i];`)
    lines.push(`${ctx.indent}          ${stmt}`)
    lines.push(`${ctx.indent}        }`)
    lines.push(`${ctx.indent}      }`)
  })

  lines.push(`${ctx.indent}    },`)
  lines.push(`${ctx.indent}    clear() {`)

  for (const arr of all_arrays) {
    lines.push(`${ctx.indent}      ${arr}.length = 0;`)
  }

  lines.push(`${ctx.indent}    }`);
  lines.push(`${ctx.indent}  };`);
  lines.push(`${ctx.indent}})();`);

  return lines
}

// Сборка одной подпрограммы (включая вложенные дочерние подпрограммы)
function emit_subprogram_fn(sp: SubProgram, ctx: Omit<CodegenStepCtx, 'sp'>, is_entry: boolean): string[] {
  if (sp.soa_meta) {
    return emit_soa_driver_fn(sp, ctx)
  }

  const step_ctx: CodegenStepCtx = { ...ctx, sp }
  const inner_indent = ctx.indent + '  '
  const lines: string[] = []

  const params_list = sp.param_names || []

  const extra_parameters = params_list.length > 0 ? `, ${params_list.join(', ')}` : String()

  if (!is_entry) {
    lines.push(`${ctx.indent}const ${sp_fn(ctx.uid, sp.id)} = ($parent, $before = null${extra_parameters}) => {`)
  }

  for (const hoisted of sp.hoisted) {
    lines.push(`${inner_indent}const ${hoisted.name} = ${ctx.expr(hoisted.initializer)};`)
  }

  // 1. Вложенные подпрограммы, принадлежащие этой subprogram
  for (const child of ctx.mod.subprograms) {
    if (child.parent_id === sp.id) {
      lines.push(...emit_subprogram_fn(child, { ...ctx, indent: inner_indent }, false))
    }
  }

  // 2. Локальные переменные (<let>)
  for (const loc of sp.locals) {
    lines.push(`${inner_indent}let ${loc.name} = ${ctx.expr(loc.expr_id)};`)
  }

  // 3. Инструкции монтирования (MountOp)
  const mount_lines = emit_mount_list(sp.mount, { ...step_ctx, indent: inner_indent }) ?? []
  lines.push(...mount_lines)

  // 5. Возврат функции патча (_dirty) => { ... }
  const patch_indent = inner_indent + '  '
  const patch_lines = emit_patch_ops(sp.patch, { ...step_ctx, indent: patch_indent })

  const next_params = params_list.map((p) => `__next_${p} = ${p}`).join(', ')
  const unmount_lines = emit_unmount_list(sp.unmount ?? [], { ...step_ctx, indent: patch_indent }) ?? []
  const has_params = params_list.length > 0
  const fn_sig = has_params ? `(_dirty = -1, ${next_params}) => {` : `(_dirty = -1) => {`

  const emit_update_body = () => {
    if (has_params) {
      for (const p of params_list) {
        lines.push(`${patch_indent}${p} = __next_${p};`)
      }
    }

    for (const loc of sp.locals) {
      lines.push(`${patch_indent}if (_dirty & ${loc.mask}) ${loc.name} = ${ctx.expr(loc.expr_id)};`)
    }

    lines.push(...patch_lines)
  }

  if (is_entry) {
    lines.push(`${inner_indent}const _update = ${fn_sig}`)
    emit_update_body()
    lines.push(`${inner_indent}};`)
    lines.push(`${inner_indent}const $self = _update;`)

    if (unmount_lines.length > 0) {
      lines.push(`${inner_indent}_update.unmount = () => {`)
      lines.push(...unmount_lines)
      lines.push(`${inner_indent}};`)
    }

    lines.push(`${inner_indent}return _update;`)
  } else if (unmount_lines.length > 0) {
    lines.push(`${inner_indent}const _update = ${fn_sig}`)
    emit_update_body()
    lines.push(`${inner_indent}};`)
    lines.push(`${inner_indent}_update.unmount = () => {`)
    lines.push(...unmount_lines)
    lines.push(`${inner_indent}};`)
    lines.push(`${inner_indent}return _update;`)
  } else {
    lines.push(`${inner_indent}return ${fn_sig}`)
    emit_update_body()
    lines.push(`${inner_indent}};`)
  }

  if (!is_entry) {
    lines.push(`${ctx.indent}};`)
  }

  return lines
}

let next_module_uid = 1

export function generate_dom_code(mod: ProgramModule): CodegenOutput {
  const uid = next_module_uid++
  const used_helpers = new Set<string>()
  const sp_by_id = new Map<number, SubProgram>()
  const expr_by_id = new Map<number, string>()

  for (const sp of mod.subprograms) {
    sp_by_id.set(sp.id, sp)
  }

  for (const e of mod.expressions) {
    expr_by_id.set(e.id, e.code)
  }

  const entry_sp = sp_by_id.get(mod.entry)

  if (!entry_sp) {
    throw new Error(`[Codegen] Entry subprogram ${mod.entry} not found`)
  }

  const base_ctx: Omit<CodegenStepCtx, 'sp'> = {
    mod,
    uid,
    indent: String(),
    sp_by_id,
    expr: (id) => expr_by_id.get(id) ?? 'undefined',
    helper: (name) => {
      used_helpers.add(name)
      return name
    },
    emit_subprogram: (sp, indent, is_entry) => emit_subprogram_fn(sp, { ...base_ctx, indent }, is_entry),
  }

  return {
    templates_init: emit_module_templates(mod, uid),
    body: emit_subprogram_fn(entry_sp, base_ctx, true).join('\n'),
    used_helpers,
  }
}