import type { SubProgram } from '@/stillflow-compiler/program'
import type { LiftedEvent, OpEmitContext, SpEmitContext } from './behavior-tree/context'
import { leaf, selector, type BtNode } from './behavior-tree/core'
import { mount_op_tree, patch_op_tree } from './dom.ops-tree'

function build_aos_roots_expr(sp: SubProgram): string {
  const root_set = new Set(sp.root_regs);
  const comp_regs = new Set<number>();

  for (const op of sp.mount) {
    if (op.op === 'MOUNT_COMPONENT' && root_set.has(op.dst)) {
      comp_regs.add(op.dst);
    }
  }

  const items = sp.root_regs.map((r) => comp_regs.has(r) ? `__comp_${r}.root` : `__s${r}`);

  return items.length === 1 ? items[0] : `[${items.join(', ')}]`;
}

function collect_soa_regs(sp: SubProgram): number[] {
  const regs = new Set<number>(sp.root_regs)

  for (const op of sp.patch) {
    if ('target' in op) {
      regs.add(op.target)
    }
  }

  return Array.from(regs).sort((a, b) => a - b)
}

function emit_patch_instructions(sp: SubProgram, base_ctx: OpEmitContext): void {
  let i = 0;

  while (i < sp.patch.length) {
    const op = sp.patch[i];

    if (op.op === 'GUARD_DIRTY') {
      base_ctx.out.push(`${base_ctx.indent}if (__dirty & ${op.mask}) {`);
      const inner_ctx: OpEmitContext = { ...base_ctx, indent: base_ctx.indent + '  ' };

      for (let k = 1; k <= op.skip_count; k++) {
        patch_op_tree({ ...inner_ctx, op: sp.patch[i + k] });
      }

      base_ctx.out.push(`${base_ctx.indent}}`);

      i += op.skip_count + 1;
    } else {
      patch_op_tree({ ...base_ctx, op });

      i++;
    }
  }
}

function emit_aos_body(ctx: SpEmitContext): void {
  const { sp, indent, out } = ctx;

  // 1. Вложенные подпрограммы (дочерние <for>, <if> и др.)
  for (const child_sp of ctx.children_by_parent.get(sp.id) ?? []) {
    ctx.emit_subprogram(child_sp, indent, out);
  }

  // 2. Локальные переменные <let>
  for (const loc of sp.locals) {
    out.push(`${indent}let ${loc.name} = ${ctx.expr(loc.expr_id)};`);
  }

  // 3. Инструкции монтирования (MountOp)
  const op_ctx: OpEmitContext = {
    ...ctx,
    is_soa: false,
  };

  for (const op of sp.mount) {
    mount_op_tree({ ...op_ctx, op });
  }

  // 4. Переменные кэша __prev_<expr_id> для AoS-патчей
  const prev_ids = new Set<number>();

  for (const op of sp.patch) {
    if (op.op === 'PATCH_TEXT' || op.op === 'PATCH_ATTR') {
      prev_ids.add(op.expr_id);
    }
  }

  for (const id of prev_ids) {
    out.push(`${indent}let __prev_${id} = ${ctx.expr(id)};`);
  }

  // 5. Функция обновления patch(__dirty, __next)
  const patch_sig =
    sp.kind === 'for_item' || sp.kind === 'recursive_component'
      ? '(__dirty = 0x7fffffff, __next)'
      : '(__dirty = 0x7fffffff)'

  out.push(`${indent}function patch${patch_sig} {`);

  if (sp.kind === 'for_item') {
    out.push(`${indent}  if (__next !== undefined) $it = __next;`);
  }

  if (sp.kind === 'recursive_component' && sp.param_names.length > 0) {
    out.push(`${indent}  if (__next !== undefined) [${sp.param_names.join(', ')}] = __next;`);
  }

  for (const loc of sp.locals) {
    if (loc.mask !== 0) {
      out.push(`${indent}  if (__dirty & ${loc.mask}) ${loc.name} = ${ctx.expr(loc.expr_id)};`);
    }
  }

  emit_patch_instructions(sp, { ...op_ctx, indent: indent + '  ' });

  out.push(`${indent}}`);
}

// --- Ветка 1: Корневая точка входа модуля ---
const entry_subprogram_branch: BtNode<SpEmitContext> = leaf(
  (ctx) => ctx.is_entry,
  (ctx) => {
    emit_aos_body(ctx)

    for (const reg of ctx.sp.root_regs) {
      ctx.out.push(`${ctx.indent}$parent.appendChild(__s${reg});`)
    }

    ctx.out.push(`${ctx.indent}return patch;`)
  }
);

// --- Ветка 2: SoA fast-path для плоских списков <for> ---
const soa_for_item_branch: BtNode<SpEmitContext> = leaf(
  (ctx) => {
    const has_nested = (ctx.children_by_parent.get(ctx.sp.id) ?? []).length > 0;
    return (
      ctx.sp.kind === 'for_item' &&
      !has_nested &&
      ctx.sp.locals.length === 0 &&
      ctx.sp.root_regs.length === 1 &&
      ctx.sp.mount.every(
        (op) => op.op !== 'MOUNT_FOR' && op.op !== 'MOUNT_IF' && op.op !== 'MOUNT_COMPONENT'
      )
    )
  },
  (ctx) => {
    const { sp, indent, out } = ctx;
    const regs = collect_soa_regs(sp);
    const root_reg = sp.root_regs[0];
    const lifted_acc: LiftedEvent[] = [];

    out.push(`${indent}const __sp_${sp.id} = /*#__PURE__*/ (() => {`);
    for (const r of regs) {
      out.push(`${indent}  const __r${r} = [];`);
    }

    // create($it, $index)
    out.push(`${indent}  function create($it, $index) {`);

    const mount_ctx: OpEmitContext = {
      ...ctx,
      indent: indent + '    ',
      is_soa: true,
      lifted_acc,
    }

    for (const op of sp.mount) {
      mount_op_tree({ ...mount_ctx, op });
    }

    for (const r of regs) {
      out.push(`${indent}    __r${r}[$index] = __s${r};`);
    }

    out.push(`${indent}    return __s${root_reg};`);
    out.push(`${indent}  }`);

    // Сохраняем поднятые события для родительского MOUNT_FOR
    if (lifted_acc.length > 0) {
      ctx.lifted_by_sp.set(sp.id, lifted_acc);
    }

    // patch($index, __dirty, $it)
    out.push(`${indent}  function patch($index, __dirty = 0x7fffffff, $it) {`);

    if (sp.kind === 'recursive_component' && sp.param_names !== undefined && sp.param_names.length > 0) {
      out.push(`${indent}  if (__next !== undefined) [${sp.param_names.join(', ')}] = __next;`);
    }

    emit_patch_instructions(sp, {
      ...ctx,
      indent: indent + '    ',
      is_soa: true,
    });

    out.push(`${indent}  }`);

    // swap(i, j), remove(idx), clear()
    out.push(`${indent}  function swap(i, j) {`);

    for (const r of regs) {
      out.push(`${indent}    const __t${r} = __r${r}[i]; __r${r}[i] = __r${r}[j]; __r${r}[j] = __t${r};`);
    }
    out.push(`${indent}  }`);

    out.push(`${indent}  function remove(idx) {`);

    for (const r of regs) {
      out.push(`${indent}    __r${r}.splice(idx, 1);`);
    }

    out.push(`${indent}  }`);

    out.push(`${indent}  function clear() {`);

    for (const r of regs) {
      out.push(`${indent}    __r${r}.length = 0;`);
    }

    out.push(`${indent}  }`);

    const masks_json = JSON.stringify(sp.field_masks ?? {})

    out.push(`${indent}  return { __soa: true, __roots: __r${root_reg}, __masks: ${masks_json}, create, patch, swap, remove, clear };`)
    out.push(`${indent}})();`)
  }
);

// --- Ветка 3 (Fallback): Универсальный AoS-путь ---
const aos_fallback_branch: BtNode<SpEmitContext> = leaf(
  () => true,
  (ctx) => {
    const { sp, indent, out } = ctx;
    const sig =
      sp.kind === 'for_item'
        ? '($it, $index)'
        : sp.kind === 'recursive_component'
          ? `([${(sp.param_names || ['__props']).join(', ')}])`
          : '()';

    out.push(`${indent}function __sp_${sp.id}${sig} {`);

    emit_aos_body({ ...ctx, indent: indent + '  ' });

    out.push(`${indent}  return { root: ${build_aos_roots_expr(sp)}, patch };`);
    out.push(`${indent}}`);
  }
)

export const subprogram_behavior_tree: BtNode<SpEmitContext> = selector(
  entry_subprogram_branch,
  soa_for_item_branch,
  aos_fallback_branch
)
