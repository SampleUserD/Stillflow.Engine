import type { WithKind } from "@/stillflow-compiler/phases/transform/nodes"

export interface ExpressionNode extends WithKind<'Expression'> {
  readonly code: string
  readonly refs: readonly string[]
}