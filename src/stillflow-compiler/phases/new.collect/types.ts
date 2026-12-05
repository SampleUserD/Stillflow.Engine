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

export interface MaskTrieNode {
  bit: DirtyMask
  children: Map<string, MaskTrieNode>
}

export class MaskTrie {
  private readonly _root: MaskTrieNode = { bit: 0, children: new Map() }

  public resolve_path_mask(segments: readonly string[], allocate: (ref: string) => DirtyMask): { leaf_bit: DirtyMask, combined_mask: DirtyMask } {
    let node = this._root
    let combined_mask = 0
    let current_key = String()

    for (let index = 0; index < segments.length; index++) {
      const segment = segments[index]

      current_key = index === 0 ? segment : `${current_key}.${segment}`

      let child = node.children.get(segment)

      if (child === undefined) {
        child = {
          bit: allocate(current_key),
          children: new Map()
        }

        node.children.set(segment, child)
      }

      combined_mask |= child.bit

      node = child
    }

    return {
      leaf_bit: node.bit,
      combined_mask
    }
  }
}