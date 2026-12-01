import type { ComponentNode } from "@/stillflow-compiler/phases/transform/nodes/node.component"
import type { DynamicTextNode } from "@/stillflow-compiler/phases/transform/nodes/node.dynamic-text"
import type { ElementNode } from "@/stillflow-compiler/phases/transform/nodes/node.element"
import type { ExpressionNode } from "@/stillflow-compiler/phases/transform/nodes/node.expression"
import type { StaticTextNode } from "@/stillflow-compiler/phases/transform/nodes/node.static-text"

export type { Attributes } from "@/stillflow-compiler/phases/transform/nodes/node.element"

export type NodeId = number

export interface WithKind<T extends string> {
  readonly kind: T
  readonly id: NodeId
}

export type Nodes =
  | ExpressionNode
  | StaticTextNode
  | DynamicTextNode
  | ComponentNode
  | ElementNode

export {
  ExpressionNode as Expression,
  StaticTextNode as StaticText,
  DynamicTextNode as DynamicText,
  ElementNode as Element,
  ComponentNode as Component
}