import { Step } from "@/stillflow-compiler/combinators"
import { Nodes } from "@/stillflow-compiler/phases/transform/nodes"
import { types } from "@babel/core"

export type ConversionStep = Step<types.Node, Nodes | Nodes[], ConversionContext>

export interface ConversionContext {
  next_id: () => number
  serialize: (node: types.Node) => string
  visit_single: (node: types.Node) => Nodes | Nodes[]
  visit_many: (nodes: types.Node[]) => Nodes[]
}