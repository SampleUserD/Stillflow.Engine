import type { Nodes, NodeId } from "@/stillflow-compiler/phases/transform"
import type { Attributes } from "@/stillflow-compiler/phases/transform/nodes"

export interface IfBranch {
  readonly condition: string | null
  readonly children: readonly AnnotatedNode[]
  readonly refs: readonly string[]
}

export interface LocalDeclaration {
  readonly name: string
  readonly initializer: string
  readonly refs: readonly string[]
}

export interface DelegatedEventBinding {
  readonly name: string
  readonly handler: string
  readonly refs: readonly string[]
  readonly delegated: true
}

export interface NonDelegatedEventBinding {
  readonly name: string
  readonly handler: string
  readonly delegated: false
}

export type EventBinding =
  | DelegatedEventBinding
  | NonDelegatedEventBinding

export interface PropertyAccessPath {
  readonly root: string
  readonly path: string[]
}

export type SugarType = Nodes['kind'] | 'if' | 'for'

export interface NodeVerdicts {
  readonly kind: SugarType,
  readonly is_static_subtree: boolean
  readonly can_clone_template: boolean
  readonly has_dynamic_bindings: boolean
  readonly is_delegated_event: boolean
  readonly is_inside_loop: boolean
}

export interface DesugarMeta {
  readonly parent_id: NodeId | null
  readonly declarations: LocalDeclaration[]
  readonly substitutions: Record<string, string>
  readonly clean_attributes: Attributes[]
  readonly events: EventBinding[]

  readonly branches?: IfBranch[]

  readonly for_specs?: {
    readonly select_code: string
    readonly select_refs: readonly string[]
    readonly index_name: string
    readonly item_name: string
    readonly on_add: string | null
  }

  readonly loop_scope?: {
    for_node_id: NodeId
    index_name: string
    item_name: string
  }
}

export interface AnnotatedNode<T extends Nodes = Nodes> {
  readonly node: T
  readonly verdicts: NodeVerdicts
  readonly desugar_meta: DesugarMeta
  readonly children: AnnotatedNode[]
}

