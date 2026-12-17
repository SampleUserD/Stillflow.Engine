import {
  DesugaringNode,
  Step,
  RegId,
  Phase04Context,
} from '@/stillflow-new-compiler/00-00-shared'
import { Options } from '@/stillflow-new-compiler/vm-abstracts'

export interface LoweringContext extends Phase04Context {
  readonly targets: Readonly<Options['targets']>
  readonly get_target_lower: (target_id: string) => {
    readonly lower_single: Step<DesugaringNode, RegId | null, LoweringContext>
    readonly lower_many: Step<readonly DesugaringNode[], (RegId | null)[], LoweringContext>
  }

  readonly lower_single: Step<DesugaringNode, RegId | null, LoweringContext>
  readonly lower_many: Step<readonly DesugaringNode[], (RegId | null)[], LoweringContext>
}

export interface LoweringRule {
  readonly name: string
  readonly priority: number
  readonly step: Step<DesugaringNode, RegId | null, LoweringContext>
}

export interface LoweringPlugin {
  readonly name: string
  readonly rules: readonly LoweringRule[]
}

export function attach_register(reg: RegId, ctx: Phase04Context): RegId {
  if (ctx.parent_reg !== null) {
    ctx.subprogram.emit_mount({ op: 'APPEND', parent: ctx.parent_reg, child: reg })
  } else {
    ctx.subprogram.emit_mount({ op: 'INSERT_ROOT', parent: -1 as RegId, instruction_register: reg })
  }

  ctx.subprogram.emit_unmount({ op: 'REMOVE_NODE', target: reg })

  return reg
}
