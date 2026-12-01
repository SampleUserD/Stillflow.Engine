import type { WithKind } from "@/stillflow-compiler/phases/transform/nodes"
import type { ExpressionNode } from "@/stillflow-compiler/phases/transform/nodes/node.expression"

export interface DynamicTextNode extends WithKind<'DynamicText'> {
  readonly value: ExpressionNode
}