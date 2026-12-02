import type { Attributes, Nodes, WithKind } from "@/stillflow-compiler/phases/transform/nodes"

export interface ComponentNode extends WithKind<'Component'> {
  readonly name: string
  readonly props: Attributes[],
  readonly children: Nodes[]
}