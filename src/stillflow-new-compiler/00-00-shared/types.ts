import { Hoisting } from "@/stillflow-new-compiler/00-00-shared"

export type RegId = number
export type ExprId = number
export type BlueprintId = number
export type SubProgramId = number

export interface LoweredHoisting {
  name: string
  initializer: ExprId
}

export type BlueprintNode =
  | {
    readonly kind: 'el',
    readonly tag: string,
    readonly static_attrs: Readonly<Record<string, string>>,
    readonly children: readonly BlueprintNode[]
  }
  | { readonly kind: 'text', readonly value: string }
  | { readonly kind: 'slot' }

export interface ProgramModule {
  readonly version: 1
  readonly entry: SubProgramId
  readonly templates: readonly string[]
  readonly expressions: readonly { readonly id: ExprId, readonly code: string }[]
  readonly subprograms: readonly SubProgram[]
}

export interface SubProgram {
  readonly param_names: readonly string[]
  readonly id: SubProgramId
  readonly parent_id: SubProgramId | null
  readonly kind: 'root' | 'for_item' | 'if_branch' | 'component_slot' | 'recursive_component' | 'target_boundary'
  readonly register_count: number
  readonly root_regs: readonly RegId[]
  readonly hoisted: readonly LoweredHoisting[]
  readonly locals: SubProgramLocal[]
  readonly mount: readonly MountOp[]
  readonly patch: readonly PatchOp[]
  readonly unmount: readonly UnmountOp[]
  readonly target_id?: string
  readonly field_masks?: Readonly<Record<string, number>>
  readonly soa_meta?: Record<string, any>
}

export interface SubProgramLocal {
  readonly name: string;
  readonly expr_id: number;
  readonly mask: number
}

export interface NavStep {
  readonly direction: 'first' | 'last' | 'next' | 'prev'
  readonly count: number
}

export type UnmountOp =
  | { readonly op: 'REMOVE_NODE'; readonly target: RegId }
  | { readonly op: 'UNMOUNT_CALL'; readonly slot: RegId }
  | { readonly op: 'UNMOUNT_SUB'; readonly slot: RegId }
  | { readonly op: 'CLEAR_FLOW'; readonly mode: 'exclusive' | 'anchored'; readonly anchor: RegId }
  | { readonly op: 'CLEAR_FOR'; readonly mode: 'exclusive' | 'anchored'; readonly anchor: RegId }
  | { readonly op: 'CLEAR_IF'; readonly mode: 'exclusive' | 'anchored'; readonly anchor: RegId }
  | { readonly op: 'UNMOUNT_TARGET', readonly slot: RegId }

export type MountOp =
  | { readonly op: 'CREATE_EL', readonly dst: RegId, readonly tag: string }
  | { readonly op: 'INSTANTIATE_BLUEPRINT', readonly dst: RegId, readonly blueprint_id: BlueprintId }
  | { readonly op: 'CHILD_AT', readonly dst: RegId, readonly src: RegId, steps: NavStep[] }
  | { readonly op: 'CREATE_STATIC_TEXT', readonly dst: RegId, readonly text: string }
  | { readonly op: 'CREATE_DYN_TEXT', readonly dst: RegId, readonly expr_id: ExprId }
  | { readonly op: 'CREATE_ANCHOR', readonly dst: RegId }
  | { readonly op: 'APPEND', readonly parent: RegId, readonly child: RegId }
  | { readonly op: 'SET_STATIC_ATTR', readonly target: RegId, readonly name: string, readonly value: string }
  | { readonly op: 'SET_DYN_ATTR', readonly target: RegId, readonly name: string, readonly expr_id: ExprId }
  | { readonly op: 'SET_TEXT'; readonly target: RegId; readonly expr_id: ExprId }
  | { readonly op: 'SET_SPREAD'; readonly target: RegId; readonly expr_id: ExprId }
  | { readonly op: 'CLONE_TEMPLATE', readonly destination: RegId, readonly template_id: number }
  | { readonly op: 'MOUNT_CALL', readonly slot: RegId, readonly anchor: RegId, readonly factory_expr_id: ExprId }
  | {
    readonly op: 'BIND_EVENT',
    readonly target: RegId,
    readonly event_name: string,
    readonly handler_expr_id: ExprId,
    readonly payload_expr_id?: ExprId,
    readonly delegated: boolean,
    readonly list_prop?: string
  }
  | {
    readonly op: 'MOUNT_FOR',
    readonly mode: 'exclusive' | 'anchored',
    readonly anchor: RegId, // родительский контейнер при 'exclusive' или CREATE_ANCHOR при 'anchored'
    readonly collection_expr_id: ExprId,
    readonly item_program_id: SubProgramId,
  }
  | {
    readonly op: 'MOUNT_IF',
    readonly mode: 'exclusive' | 'anchored',
    readonly anchor: RegId,
    readonly branches: readonly { readonly condition_expr_id: ExprId | null, readonly branch_program_id: SubProgramId }[],
  }
  | {
    readonly op: 'MOUNT_TARGET',
    readonly anchor: RegId,
    readonly slot: RegId,
    readonly subprogram_id: number
    readonly context_expr_id: ExprId
  }
  | {
    readonly op: 'MOUNT_COMPONENT',
    readonly dst: RegId,
    readonly program_id: SubProgramId,
    readonly props_expr_id: ExprId,
  }
  | { readonly op: 'PATCH_TEXT', readonly target: RegId, readonly expr_id: ExprId }
  | { readonly op: 'INSERT_ROOT', readonly parent: RegId, readonly instruction_register: RegId }
  | {
    readonly op: 'CANVAS_RECT'
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly fill: number
  }

export type PatchOp =
  | { readonly op: 'GUARD_DIRTY', readonly mask: number, readonly skip_count: number }
  | { readonly op: 'PATCH_TEXT', readonly target: RegId, readonly expr_id: ExprId }
  | { readonly op: 'PATCH_ATTR', readonly target: RegId, readonly name: string, readonly expr_id: ExprId }
  | { readonly op: 'PATCH_FOR', readonly mode: 'exclusive' | 'anchored', readonly anchor: RegId, readonly collection_expr_id: ExprId, readonly item_program_id: SubProgramId }
  | { readonly op: 'PATCH_IF', readonly mode: 'exclusive' | 'anchored', readonly anchor: RegId, readonly branches: readonly { readonly condition_expr_id: ExprId | null, readonly branch_program_id: SubProgramId }[] }
  | { readonly op: 'PATCH_COMPONENT', readonly instruction_register: RegId, readonly program_id: SubProgramId, readonly props_expr_id: ExprId }
  | { readonly op: 'PATCH_SPREAD', readonly target: number, readonly expr_id: number }
  | { readonly op: 'PATCH_MOUNT', readonly slot: RegId, readonly anchor: RegId, readonly factory_expr_id: ExprId }
  | { readonly op: 'PATCH_TARGET', readonly slot: RegId }
  | {
    readonly op: 'PATCH_CANVAS_RECT'
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly fill: number
  }