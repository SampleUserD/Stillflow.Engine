import type {
  CollectedNode,
  CollectSummary,
} from "@/stillflow-compiler/phases/new.collect/types"
import type { ProgramModule } from "@/stillflow-compiler/program"
import { ProgramBuilder } from "./builder"
import { run_lowering_fsm, type LoweringDispatchTable } from "./fsm"
import {
  create_control_flow_handlers,
  unreachable_in_blueprint,
} from "./transitions/control-flow"
import {
  on_blueprint_element,
  on_live_element,
  on_top_root_element,
} from "./transitions/element"
import {
  on_blueprint_dynamic_text,
  on_blueprint_static_text,
  on_live_dynamic_text,
  on_live_static_text,
} from "./transitions/text-and-expression"

const { on_for, on_if, on_component } = create_control_flow_handlers(() => LOWERING_DISPATCH_TABLE)

export const LOWERING_DISPATCH_TABLE: LoweringDispatchTable = {
  top_root: {
    Element: on_top_root_element,
    StaticText: on_live_static_text,
    DynamicText: on_live_dynamic_text,
    Expression: on_live_dynamic_text,
    for: on_for,
    if: on_if,
    Component: on_component,
  },
  blueprint: {
    Element: on_blueprint_element,
    StaticText: on_blueprint_static_text,
    DynamicText: on_blueprint_dynamic_text,
    Expression: on_blueprint_dynamic_text,
    for: unreachable_in_blueprint,
    if: unreachable_in_blueprint,
    Component: unreachable_in_blueprint,
  },
  live_dom: {
    Element: on_live_element,
    StaticText: on_live_static_text,
    DynamicText: on_live_dynamic_text,
    Expression: on_live_dynamic_text,
    for: on_for,
    if: on_if,
    Component: on_component,
  },
}

export function lower_to_program(root: CollectedNode, summary: CollectSummary): ProgramModule {
  const program = new ProgramBuilder(summary)
  const entry = program.create_subprogram("root", null)

  run_lowering_fsm(LOWERING_DISPATCH_TABLE, [root], { program, subprogram: entry })

  return program.build(entry.id)
}
