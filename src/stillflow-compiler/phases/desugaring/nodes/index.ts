import type { Step } from "@/stillflow-compiler/combinators"
import type { AnnotatedNode } from "@/stillflow-compiler/phases/desugaring/nodes/node.annotation"
import type { NodeId } from "@/stillflow-compiler/phases/transform"

export type { AnnotatedNode } from "@/stillflow-compiler/phases/desugaring/nodes/node.annotation"

export interface DesugarContext {
  readonly current_loop_scope?: {
    readonly for_node_id: NodeId
    readonly item_name: string
    readonly index_name: string
  }

  readonly with_loop_scope: (scope: NonNullable<DesugarContext['current_loop_scope']>) => DesugarContext
  readonly desugar_single: (node: AnnotatedNode) => AnnotatedNode | null
  readonly desugar_many: (nodes: readonly AnnotatedNode[]) => AnnotatedNode[]
}

export type DesugarStep = Step<AnnotatedNode, AnnotatedNode, DesugarContext>
