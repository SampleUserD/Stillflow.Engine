import type { SlotId, SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { CoreBlock, CoreMountOp, CorePatchOp, CoreUnmountOp } from '@/stillflow-final-compiler/00-core/hir.core'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { SymbolTable } from '@/stillflow-final-compiler/00-core/symbol-table'
import type { ProgramBuilder, SubProgramBuilder } from './builder'
import type { ExprId, MountOp, PatchOp, ProgramModule, RegId, SubProgram, SubProgramId, SubProgramKind, UnmountOp } from '@/stillflow-final-compiler/00-core/lir.types'

export interface LowerCtx {
  readonly symbols: SymbolTable
  readonly program: ProgramBuilder
  readonly subprogram: SubProgramBuilder
  readonly slots: Map<SlotId, RegId>
  readonly local_symbols: ReadonlySet<SymbolId>
  readonly captured_vars: Set<SymbolId>
  readonly uid: number

  get_function_sp(fn_sym: SymbolId): SubProgramId
  expr_to_code(expr: ExpressionIR): string
  get_slot_reg(slot: SlotId): RegId
  set_slot_reg(slot: SlotId, reg: RegId): void
  lower_expr(expr: ExpressionIR): ExprId
  lower_subblock(
    kind: SubProgramKind,
    block: CoreBlock,
    own_params?: readonly SymbolId[],
    needs_before?: boolean,
    target_id?: string
  ): SubProgramId
  lower_mount_op(op: CoreMountOp): void
  lower_patch_op(op: CorePatchOp): void
  lower_unmount_op(op: CoreUnmountOp): void
}

export interface CodegenCtx {
  readonly mod: ProgramModule
  readonly uid: number
  readonly sp: SubProgram
  readonly sp_by_id: ReadonlyMap<SubProgramId, SubProgram>
  readonly expr: (id: ExprId) => string
  readonly line: (code: string) => void
  readonly block: (header: string, body: () => void, suffix?: string) => void
  readonly require_for_helper: (flags: number) => string
  readonly require_if_helper: (flags: number) => string
  readonly require_runtime_helper: (name: string) => string
  readonly require_sf_event: (event_name: string) => string
}

export interface FeaturePlugin {
  readonly name: string
  readonly priority?: number
  readonly lowering?: {
    readonly mount?: (op: CoreMountOp, ctx: LowerCtx) => boolean
    readonly patch?: (op: CorePatchOp, ctx: LowerCtx) => boolean
    readonly unmount?: (op: CoreUnmountOp, ctx: LowerCtx) => boolean
  }
  readonly codegen?: {
    readonly mount?: (op: MountOp, ctx: CodegenCtx) => boolean
    readonly patch?: (op: PatchOp, ctx: CodegenCtx) => boolean
    readonly unmount?: (op: UnmountOp, ctx: CodegenCtx) => boolean
  }
}

export interface TargetDefinition {
  readonly target_id: string
  readonly runtime_pkg?: string
  readonly helpers_pkg?: string
  readonly features: readonly FeaturePlugin[]
  readonly emit_header?: (mod: ProgramModule, uid: number) => string
}
