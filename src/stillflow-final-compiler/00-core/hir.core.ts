import type { SlotId, SymbolId } from "@/stillflow-final-compiler/00-core/ids"
import type { ExpressionIR } from "@/stillflow-final-compiler/00-core/ir.expression"

export const enum ForFlags {
  NONE = 0,
  IS_EXCLUSIVE = 1 << 0, // Единственный ребёнок в контейнере (нет соседей ни слева, ни справа)
  IS_SOA = 1 << 1, // Запекаемый 1-корневой элемент без вложенных <if>/<for>/<mount>
  HAS_UNMOUNT = 1 << 2, // Внутри элемента цикла есть операции unmount (вложенные <for>/<if>/<mount>)
  HAS_PATCH_ALL = 1 << 3, // Внутри элемента цикла есть зависимость от внешних реактивных переменных (нужен patch_all)
}

export const enum IfFlags {
  NONE = 0,
  IS_EXCLUSIVE = 1 << 0, // Единственный ребёнок в контейнере (очистка через parent.textContent = '', без before и prev_sibling)
  HAS_UNMOUNT = 1 << 1, // Хотя бы в одной ветке есть операции unmount (вложенные <for>/<if>/<mount>)
}


export interface CoreBlock {
  readonly mount: readonly CoreMountOp[]
  readonly patch: readonly CorePatchOp[]
  readonly unmount: readonly CoreUnmountOp[]
}

export type CoreMountOp =
  | { readonly kind: 'AllocSlot'; readonly slot: SlotId }
  | { readonly kind: 'SetText'; readonly slot: SlotId; readonly expression: ExpressionIR; readonly parent_slot: SlotId; readonly has_next_sibling: boolean; }
  | { readonly kind: 'MountStaticSubtree'; readonly root_slot: SlotId; readonly parent_slot: SlotId; readonly tree: StaticSubtree; readonly has_next_sibling: boolean; readonly inner_slots: readonly { slot: SlotId; path: readonly number[] }[] }
  | { readonly kind: 'CreateElement'; readonly slot: SlotId; readonly tag: string; readonly parent_slot: SlotId; readonly has_next_sibling: boolean; }
  | { readonly kind: 'SetStaticAttr'; readonly slot: SlotId; readonly name: string; readonly value: string | boolean }
  | { readonly kind: 'SetExprAttr'; readonly slot: SlotId; readonly name: string; readonly expr: ExpressionIR }
  | { readonly kind: 'CreateText'; readonly slot: SlotId; readonly expression: ExpressionIR; readonly parent_slot: SlotId; readonly has_next_sibling: boolean; }
  | { readonly kind: 'MountBranch'; readonly parent_slot: SlotId | null; readonly flags: number; readonly anchor_slot: SlotId; readonly branches: Array<{ readonly test: ExpressionIR; readonly body: CoreBlock }>; readonly has_next_sibling: boolean; }
  | { readonly kind: 'MountCollection'; readonly anchor_slot: SlotId; readonly collection: ExpressionIR; readonly item: SymbolId; readonly index: SymbolId; readonly flags: number; readonly has_next_sibling: boolean; readonly item_block: CoreBlock; readonly parent_slot: SlotId | null }
  | { readonly kind: 'MountDynamic'; readonly parent_slot: SlotId | null; readonly anchor_slot: SlotId; readonly expression: ExpressionIR; readonly has_next_sibling: boolean; }
  | { readonly kind: 'SwitchTarget'; readonly host_slot: SlotId; readonly target_id: string; readonly body: CoreBlock; readonly has_next_sibling: boolean; }
  | { readonly kind: 'InvokeRecursive'; readonly parent_slot: SlotId | null; readonly anchor_slot: SlotId; readonly fn: SymbolId; readonly args: readonly ExpressionIR[]; readonly has_next_sibling: boolean; }

export type CorePatchOp =
  | { readonly kind: 'PatchRecursive', readonly mask: number, readonly anchor_slot: SlotId, fn: SymbolId, args: readonly ExpressionIR[] }
  | { readonly kind: 'ExecPatch'; readonly mask: number; readonly target_ctx: SymbolId; readonly expression: ExpressionIR; }
  | { readonly kind: 'PatchAttr'; readonly mask: number; readonly slot: SlotId; readonly name: string; readonly expression: ExpressionIR }
  | { readonly kind: 'PatchText'; readonly mask: number; readonly slot: SlotId; readonly expression: ExpressionIR }
  | { readonly kind: 'PatchBranch'; readonly parent_slot: SlotId | null; readonly mask: number; readonly flags: number; readonly anchor_slot: SlotId; readonly branches: Array<{ readonly test: ExpressionIR; readonly body: CoreBlock }>; readonly has_next_sibling: boolean; }
  | { readonly kind: 'PatchCollection'; readonly parent_slot: SlotId | null; readonly mask: number; readonly anchor_slot: SlotId; readonly collection: ExpressionIR; readonly item: SymbolId; readonly index: SymbolId; readonly flags: number; readonly has_next_sibling: boolean; readonly item_block: CoreBlock }
  | { readonly kind: 'PatchDynamic'; readonly mask: number; readonly anchor_slot: SlotId; readonly expression: ExpressionIR; readonly has_next_sibling: boolean }

export type CoreUnmountOp =
  | { readonly kind: 'DisposeSlot'; readonly slot: SlotId }

export interface StaticSubtree {
  readonly tag: string
  readonly attrs: readonly { readonly name: string; readonly value: string | boolean }[]
  readonly children: readonly (StaticSubtree | { readonly text: string } | { readonly slotPlaceholder: SlotId })[]
}