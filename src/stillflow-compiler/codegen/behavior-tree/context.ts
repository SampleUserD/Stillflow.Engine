import type { ProgramModule, SubProgram } from '@/stillflow-compiler/program'

export interface LiftedEvent {
  readonly event_name: string
  readonly prop: string
}

export interface CodegenContext {
  readonly mod: ProgramModule
  readonly uid: number
  readonly children_by_parent: ReadonlyMap<number | null, readonly SubProgram[]>
  readonly lifted_by_sp: Map<number, LiftedEvent[]>
  readonly used_helpers: Set<string>
  readonly expr: (id: number) => string
  readonly helper: (name: string) => string
  readonly emit_subprogram: (sp: SubProgram, indent: string, out: string[]) => void
}

export interface SpEmitContext extends CodegenContext {
  readonly sp: SubProgram
  readonly indent: string
  readonly out: string[]
  readonly is_entry: boolean
}

export interface OpEmitContext extends CodegenContext {
  readonly sp: SubProgram
  readonly indent: string
  readonly out: string[]
  readonly is_soa: boolean
  readonly lifted_acc?: LiftedEvent[]
}
