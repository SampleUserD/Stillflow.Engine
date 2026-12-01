import type { WithKind } from "@/stillflow-compiler/phases/transform/nodes"

export interface StaticTextNode extends WithKind<'StaticText'> {
  readonly value: string
}