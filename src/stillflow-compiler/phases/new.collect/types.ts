import type { AnnotatedNode } from "@/stillflow-compiler/phases/desugaring"
import type { Frame } from "@/stillflow-compiler/phases/new.collect/origins/frame"
import type { Component } from "@/stillflow-compiler/abstracts/vm.target"

export type ExpressionId = number
export type DirtyMask = number

export interface CollectedNodeVerdicts {
  readonly has_subtree_dynamics: boolean
  readonly has_recursive_component: boolean

  readonly recursive_component?: {
    readonly name: string
    readonly parameters: readonly string[]
    readonly body: CollectedNode
  }
}

export interface CollectedNodeDirty {
  readonly mask: DirtyMask
}

export interface CollectedNodeContext {
  readonly expressions_ids: ReadonlyMap<string, ExpressionId>
  readonly dirty_masks: ReadonlyMap<string, DirtyMask>
}

export interface CollectedNodeBase {
  readonly type: 'base'
  readonly annotated: AnnotatedNode
  readonly verdicts: CollectedNodeVerdicts
  readonly context: CollectedNodeContext
  readonly dirty: CollectedNodeDirty
  readonly children: CollectedNode[]
}

export type CollectedNodeIfBranch =
  | { has_condition: true, condition: ExpressionId, children: readonly CollectedNode[] }
  | { has_condition: false, children: readonly CollectedNode[] }

export interface CollectedNodeIf extends Omit<CollectedNodeBase, 'type'> {
  readonly type: 'if'
  readonly branches: readonly CollectedNodeIfBranch[]
}

export type CollectedNode =
  | CollectedNodeBase
  | CollectedNodeIf

export type DirtyKind = 'expression' | 'property_path' | 'watch_mask';

export interface DirtyEntryBase {
  readonly type: 'base'
  readonly bit: DirtyMask
  readonly mask: DirtyMask
  readonly kind: DirtyKind
  readonly code: string
  readonly expression_id: ExpressionId
}

export interface DirtyEntryProperty extends Omit<DirtyEntryBase, 'type'> {
  readonly type: 'property'
  readonly root_ref: string
  readonly field_path: readonly string[]
}

export type DirtyEntry =
  | DirtyEntryBase
  | DirtyEntryProperty

export interface CollectSummary {
  expressions: ReadonlyArray<{ id: ExpressionId, code: string }>
  dirty_checks: ReadonlyArray<DirtyEntry>
  for_items_masks: ReadonlyMap<number, Readonly<Record<string, DirtyMask>>>
}

export interface CollectTargetComponent {
  readonly type: 'component',
  readonly name: string
  readonly callsite: AnnotatedNode
  readonly component: Component
}

export interface CollectTargetNode {
  readonly type: 'node',
  readonly node: AnnotatedNode
}

export type CollectTarget =
  | CollectTargetComponent
  | CollectTargetNode

export interface CollectContext {
  readonly scope: Frame
  readonly target: CollectTarget
  readonly registries: {
    readonly components: ReadonlyMap<string, Component>
  }
}