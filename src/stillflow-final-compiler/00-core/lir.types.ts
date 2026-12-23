import type { Brand, NodeId, SymbolId } from '@/stillflow-final-compiler/00-core/ids'

export type RegId = Brand<number, 'reg-id'>
export type ExprId = Brand<number, 'expr-id'>
export type SubProgramId = Brand<number, 'subprogram-id'>
export type TemplateId = Brand<number, 'template-id'>

export type SubProgramKind =
  | 'root'       // Точка входа приложения ($root)
  | 'branch'     // Ветка <if> / <elif> / <else>
  | 'loop-item'  // Элемент списка <for>
  | 'dynamic'    // Динамический слот <mount> или вложенный $(...)
  | 'target'     // Контекст переключения рендерера <target id="...">
  | 'function'   // Неинлайненная функция (рекурсивная или hoistable)
  | 'soa-driver'

export interface SubProgramLocal {
  readonly name: string
  readonly expr_id: ExprId
  readonly mask: number
}

export interface LoweredHoisting {
  readonly name: string
  readonly initializer: ExprId
}

export interface SubProgram {
  readonly id: SubProgramId
  readonly kind: SubProgramKind
  readonly parent_id: SubProgramId | null
  readonly target_id?: string

  // Lambda Lifting: имена параметров (свои пропсы + захваченные переменные родителя)
  readonly captured_params: readonly string[]
  readonly captured_symbols: readonly SymbolId[]
  readonly own_params: readonly string[]
  // Нужен ли аргумент $before в сигнатуре фабрики монтирования (только для DOM при наличии правого соседа)
  readonly needs_before: boolean

  readonly register_count: number
  readonly root_regs: readonly RegId[]
  readonly hoisted: readonly LoweredHoisting[]
  readonly locals: readonly SubProgramLocal[]

  readonly mount: readonly MountOp[]
  readonly patch: readonly PatchOp[]
  readonly unmount: readonly UnmountOp[]

  // Метаданные для SoA-драйвера списка (колонки, маски полей, template_id)
  readonly soa_meta?: Readonly<Record<string, unknown>>
}

export interface RegisteredExpression {
  readonly id: ExprId
  readonly code: string
}

export interface ProgramModule {
  readonly version: 1
  readonly entry: SubProgramId
  readonly templates: readonly string[]
  readonly expressions: readonly RegisteredExpression[]
  readonly subprograms: readonly SubProgram[]
  readonly local_scope_sps: ReadonlyMap<NodeId, { readonly sp_id: SubProgramId; readonly self: SymbolId }>
}

// === Атомарные инструкции LIR (Mount / Patch / Unmount) ===

export type MountOp =
  | {
    readonly op: 'CLONE_TEMPLATE'
    readonly dst: RegId
    readonly template_id: TemplateId
    readonly append: boolean
    readonly parent: string
    readonly targets: readonly { readonly dst: RegId; readonly path: readonly number[] }[]
  }
  | { readonly op: 'CREATE_ELEMENT'; readonly dst: RegId; readonly tag: string; readonly parent: RegId | null; readonly append: boolean }
  | { readonly op: 'CREATE_TEXT'; readonly dst: RegId; readonly expr_id: ExprId; readonly parent: RegId | null; readonly append: boolean }
  | { readonly op: 'CREATE_ANCHOR'; readonly dst: RegId; readonly parent: RegId | null; readonly append: boolean }
  | { readonly op: 'SET_STATIC_ATTR'; readonly target: RegId; readonly name: string; readonly value: string | boolean }
  | { readonly op: 'SET_EXPR_ATTR'; readonly target: RegId; readonly name: string; readonly expr_id: ExprId }
  | { readonly op: 'SET_TEXT'; readonly dst: RegId; readonly expr_id: ExprId; }
  | {
    readonly op: 'MOUNT_IF'
    readonly state_reg: RegId
    readonly parent: string
    readonly anchor: RegId | null
    readonly flags: number // 2-битная маска IfFlags (IS_EXCLUSIVE | HAS_UNMOUNT)
    readonly branches: readonly { readonly cond_expr_id: ExprId | null; readonly sp_id: SubProgramId }[]
  }
  | {
    readonly op: 'MOUNT_FOR'
    readonly state_reg: RegId
    readonly parent: string
    readonly anchor: RegId | null
    readonly flags: number // 4-битная маска ForFlags (IS_EXCLUSIVE | IS_SOA | HAS_UNMOUNT | HAS_PATCH_ALL)
    readonly collection_expr_id: ExprId
    readonly item_sp_id: SubProgramId
  }
  | { readonly op: 'MOUNT_DYNAMIC'; readonly parent: string; readonly state_reg: RegId; readonly anchor: RegId | null; readonly expr_id: ExprId; readonly is_exclusive: boolean }
  | { readonly op: 'MOUNT_SUBPROGRAM'; readonly state_reg: RegId; readonly sp_id: SubProgramId; readonly parent: RegId | null; readonly args: readonly ExprId[] }

export type PatchOp =
  | { readonly op: 'GUARD_DIRTY'; readonly mask: number; readonly skip_count: number }
  | { readonly op: 'EXEC_PATCH'; readonly target_ctx: string; readonly expr_id: ExprId; readonly mask: number }
  | { readonly op: 'PATCH_ATTR'; readonly target: RegId; readonly name: string; readonly expr_id: ExprId }
  | { readonly op: 'PATCH_TEXT'; readonly target: RegId; readonly expr_id: ExprId }
  | {
    readonly op: 'PATCH_IF'
    readonly state_reg: RegId
    readonly anchor: RegId | null
    readonly flags: number
    readonly parent: string
    readonly branches: readonly { readonly cond_expr_id: ExprId | null; readonly sp_id: SubProgramId }[]
  }
  | {
    readonly op: 'PATCH_FOR'
    readonly state_reg: RegId
    readonly anchor: RegId | null
    readonly parent: string
    readonly flags: number
    readonly collection_expr_id: ExprId
    readonly item_sp_id: SubProgramId
  }
  | { readonly op: 'PATCH_DYNAMIC'; readonly state_reg: RegId; readonly anchor: RegId | null; readonly expr_id: ExprId; readonly is_exclusive: boolean }
  | { readonly op: 'PATCH_RECURSIVE'; readonly state_reg: RegId; readonly args: readonly ExprId[] }

export type UnmountOp =
  | { readonly op: 'UNMOUNT_STATE'; readonly state_reg: RegId }
  | { readonly op: 'UNMOUNT_IF'; readonly state_reg: RegId; readonly anchor: RegId | null; readonly flags: number }
  | { readonly op: 'UNMOUNT_FOR'; readonly state_reg: RegId; readonly anchor: RegId | null; readonly flags: number }
  | { readonly op: 'REMOVE_NODE'; readonly target: RegId }
