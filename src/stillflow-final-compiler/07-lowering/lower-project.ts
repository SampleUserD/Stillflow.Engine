import type { NodeId, SlotId, SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { CoreBlock, CoreMountOp, CorePatchOp, CoreUnmountOp } from '@/stillflow-final-compiler/00-core/hir.core'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { ExprId, ProgramModule, RegId, SubProgramId, SubProgramKind } from '@/stillflow-final-compiler/00-core/lir.types'
import type { DesugaredProject } from '@/stillflow-final-compiler/06-desugar/desugar-project'
import { ProgramBuilder, type SubProgramBuilder } from './builder'
import { print_expression, type ExprPrintContext } from './print-expression'
import type { FeaturePlugin, LowerCtx, TargetDefinition } from './plugin'

const sp_fn = (uid: number, id: number): string => `__sp_${uid}_${id}`

export function lower_project(
  project: DesugaredProject,
  default_target: TargetDefinition,
  targets: ReadonlyMap<string, TargetDefinition>,
  module_uid: number
): ProgramModule | Error {
  const { symbols, entry_self, entry_block, functions } = project
  const program = new ProgramBuilder()

  const fn_sp_by_symbol = new Map<SymbolId, SubProgramId>()
  const fn_builders = new Map<SymbolId, SubProgramBuilder>()

  const sort_plugins = (def: TargetDefinition): readonly FeaturePlugin[] =>
    [...def.features].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))

  const lower_block = (
    kind: SubProgramKind,
    parent_id: SubProgramId | null,
    block: CoreBlock,
    own_params: readonly SymbolId[],
    needs_before: boolean,
    active_target: TargetDefinition,
    explicit_target_id?: string,
    existing_sp?: SubProgramBuilder,
    out_captured?: Set<SymbolId>
  ): SubProgramId => {
    const sp: SubProgramBuilder = existing_sp ?? program.create_subprogram(kind, parent_id)
    sp.set_needs_before(needs_before)

    if (explicit_target_id) {
      sp.set_target_id(explicit_target_id)
    }

    const slots = new Map<SlotId, RegId>()
    const local_symbols = new Set<SymbolId>(own_params)
    const captured_vars = new Set<SymbolId>()
    const plugins = sort_plugins(active_target)

    const compile_reactive_expr = (
      self_sym: SymbolId,
      inner_block: CoreBlock,
      _captures: readonly SymbolId[]
    ): SubProgramId => {
      return lower_block('dynamic', sp.id, inner_block, [self_sym], false, active_target)
    }

    const expr_ctx: ExprPrintContext = {
      symbols,
      local_symbols,
      captured_out: captured_vars,
      compile_reactive_expr,
    }

    const expr_to_code = (expr: ExpressionIR): string => {
      if (expr.kind === 'reactive-expr') {
        const sub_id = compile_reactive_expr(expr.self, { mount: [], patch: [], unmount: [] }, expr.captures)
        return sp_fn(module_uid, sub_id)
      }
      return print_expression(expr, expr_ctx)
    }

    const ctx: LowerCtx = {
      symbols,
      program,
      subprogram: sp,
      slots,
      local_symbols,
      captured_vars,
      uid: module_uid,
      get_function_sp: (fn_sym) => {
        const id = fn_sp_by_symbol.get(fn_sym)
        if (id === undefined) throw new Error(`[Lowering] No SubProgram found for function ${symbols.mangle(fn_sym)}`)
        return id
      },
      get_slot_reg: (slot) => {
        const r = slots.get(slot)
        if (r === undefined) throw new Error(`[Lowering] Slot ${slot} used before allocation`)
        return r
      },
      set_slot_reg: (slot, reg) => {
        slots.set(slot, reg)
      },
      expr_to_code,
      lower_expr: (expr) => program.register_expression(expr_to_code(expr)),
      lower_subblock: (sub_kind, sub_block, sub_own_params = [], sub_needs_before = false, next_target_id) => {
        const next_target = next_target_id ? (targets.get(next_target_id) ?? active_target) : active_target
        const child_captured = new Set<SymbolId>()
        const sub_id = lower_block(sub_kind, sp.id, sub_block, sub_own_params, sub_needs_before, next_target, next_target_id, undefined, child_captured)

        for (const cap_id of child_captured) {
          if (!local_symbols.has(cap_id)) {
            captured_vars.add(cap_id)
          }
        }

        return sub_id
      },
      lower_mount_op: (op) => dispatch_mount(op),
      lower_patch_op: (op) => dispatch_patch(op),
      lower_unmount_op: (op) => dispatch_unmount(op),
    }

    const dispatch_mount = (op: CoreMountOp): void => {
      for (const p of plugins) {
        if (p.lowering?.mount?.(op, ctx)) return
      }
      throw new Error(`[Lowering] No plugin handled mount op "${op.kind}" in target "${active_target.target_id}"`)
    }

    const dispatch_patch = (op: CorePatchOp): void => {
      for (const p of plugins) {
        if (p.lowering?.patch?.(op, ctx)) return
      }
      throw new Error(`[Lowering] No plugin handled patch op "${op.kind}" in target "${active_target.target_id}"`)
    }

    const dispatch_unmount = (op: CoreUnmountOp): void => {
      for (const p of plugins) {
        if (p.lowering?.unmount?.(op, ctx)) return
      }
      throw new Error(`[Lowering] No plugin handled unmount op "${op.kind}" in target "${active_target.target_id}"`)
    }

    // 1. Понижаем все Mount-операции
    for (const op of block.mount) {
      dispatch_mount(op)
    }

    // 2. Группируем Patch-операции по битовой маске (O(N), без поиска назад по массиву!)
    const ops_by_mask = new Map<number, CorePatchOp[]>()
    for (const op of block.patch) {
      let bucket = ops_by_mask.get(op.mask)
      if (!bucket) {
        bucket = []
        ops_by_mask.set(op.mask, bucket)
      }
      bucket.push(op)
    }

    for (const [mask, group] of ops_by_mask) {
      if (mask === 0) {
        for (const op of group) dispatch_patch(op)
      } else {
        // Временно перехватываем эмиссию в локальный буфер, чтобы обернуть в GUARD_DIRTY
        const before_len = sp.build().patch.length
        for (const op of group) dispatch_patch(op)
        const full_patch = sp.build().patch
        const emitted = full_patch.slice(before_len)
          // Откатываем хвост и эмитим с GUARD_DIRTY
          ; (sp as unknown as { _patch: unknown[] })._patch.length = before_len
        sp.emit_guarded_patch(mask, emitted)
      }
    }

    // 3. Понижаем Unmount-операции в обратном порядке
    for (let i = block.unmount.length - 1; i >= 0; i--) {
      dispatch_unmount(block.unmount[i])
    }

    // 4. Фиксируем собственные параметры и захваченные переменные для Lambda Lifting
    sp.set_own_params(own_params.map((id) => symbols.mangle(id)))
    sp.set_captured_params(Array.from(captured_vars), symbols)

    if (out_captured !== undefined) {
      for (const id of captured_vars) {
        out_captured.add(id)
      }
    }

    return sp.id
  }


  // 1. Компилируем все неинлайненные функции (рекурсивные и hoistable) на уровне модуля
  for (const fn of functions.values()) {
    const builder = program.create_subprogram('function', null)
    fn_sp_by_symbol.set(fn.symbol_id, builder.id)
    fn_builders.set(fn.symbol_id, builder)
  }

  // 2. Понижаем тела всех рекурсивных функций в их заготовленные SubProgramBuilder
  for (const fn of functions.values()) {
    lower_block('function', null, fn.body, fn.params, true, default_target, undefined, fn_builders.get(fn.symbol_id))
  }

  const local_scope_sps = new Map<NodeId, { readonly sp_id: SubProgramId; readonly self: SymbolId }>()

  for (const ls of project.local_scopes) {
    const sp_id = lower_block('dynamic', null, ls.body, [ls.self], true, default_target)

    local_scope_sps.set(ls.id, { sp_id, self: ls.self })
  }

  program.set_local_scope_sps(local_scope_sps)

  // 3. Компилируем главный блок приложения ($root)
  const entry_sp_id = lower_block('root', null, entry_block, [entry_self], false, default_target)

  return program.build(entry_sp_id)
}
