import { CollectedNode } from "@/stillflow-compiler/phases/new.collect/types"
import { SugarType } from "@/stillflow-compiler/phases/desugaring"
import { ProgramBuilder, SubProgramBuilder } from "@/stillflow-compiler/phases/new.lowering/builder"

export type PlacementState = 'top_root' | 'blueprint' | 'live_dom'

export type TransitionHandler = (node: CollectedNode, context: LoweringFSMContext) => number | null

export type RegisterId = number

export interface BuilderContext {
  readonly program: ProgramBuilder
  readonly subprogram: SubProgramBuilder
}

export interface LoweringFSMContext {
  readonly state: PlacementState

  readonly parent_register: RegisterId
  readonly index_path: number[]
  readonly child_index: number

  readonly flags: {
    readonly is_exclusive_container: boolean
  }

  readonly builder: BuilderContext

  readonly step: (node: CollectedNode, next: Omit<LoweringFSMContext, 'builder' | 'step'>) => number | null
}

export type LoweringDispatchTable = Readonly<
  Record<
    PlacementState,
    Readonly<
      Record<SugarType, TransitionHandler>
    >
  >
>

export const TOMBSTONE = -1

export function run_lowering_fsm(table: LoweringDispatchTable, root_nodes: readonly CollectedNode[], builder: BuilderContext): void {
  const step = (
    node: CollectedNode,
    partial: Omit<LoweringFSMContext, 'builder' | 'step'>
  ): number | null => {
    const kind = node.annotated.verdicts.kind
    const handler = table[partial.state][kind]

    return handler(node, { ...partial, builder, step })
  }

  for (let index = 0; index < root_nodes.length; index++) {
    const register = step(root_nodes[index], {
      state: 'top_root',
      parent_register: TOMBSTONE,
      index_path: [],
      child_index: index,
      flags: {
        is_exclusive_container: false
      }
    })

    if (register !== null) {
      builder.subprogram.add_root_reg(register)
    }
  }
}