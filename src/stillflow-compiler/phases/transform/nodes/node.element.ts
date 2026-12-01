import type { Nodes, WithKind } from "@/stillflow-compiler/phases/transform/nodes"
import type { ExpressionNode } from "@/stillflow-compiler/phases/transform/nodes/node.expression"

export interface Attribute<T extends string, V> {
  readonly type: T
  readonly value: V
  readonly name: string
}

export type Attributes =
  | Attribute<'boolean', 'true'>
  | Attribute<'static', string>
  | { type: 'expression', name: string, code: string, refs: readonly string[] }
  | { type: 'spread', code: string, refs: readonly string[] }

export interface ElementNode extends WithKind<'Element'> {
  readonly tag: string
  readonly attributes: Attributes[]
  readonly children: Nodes[]
}