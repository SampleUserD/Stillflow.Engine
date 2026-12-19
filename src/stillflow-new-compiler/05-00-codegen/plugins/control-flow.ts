import { Step } from '@/stillflow-new-compiler/00-00-shared'
import { MountOp, PatchOp, UnmountOp } from '@/stillflow-new-compiler/00-00-shared/types'
import { CodegenPlugin, CodegenStepCtx, reg, sp_fn } from '@/stillflow-new-compiler/00-00-shared/target'

const mount_flow: Step<MountOp, boolean, CodegenStepCtx> = (op, ctx) => {
  const { emitter } = ctx

  switch (op.op) {
    case 'MOUNT_FOR': {
      const fn = ctx.helper(op.mode === 'exclusive' ? '__mount_for_exclusive' : '__mount_for')
      emitter.line(`${fn}(${reg(op.anchor)}, ${ctx.expr(op.collection_expr_id)}, ${sp_fn(ctx.uid, op.item_program_id)});`)
      return true
    }
    case 'MOUNT_TARGET': {
      const slot_var = reg(op.slot)
      const fn_var = sp_fn(ctx.uid, op.subprogram_id)

      if (op.context_expr_id !== undefined) {
        emitter.declaration('const', [
          [slot_var, `${fn_var}(${ctx.expr(op.context_expr_id)}, null)`],
        ])
      } else {
        const anchor_var = reg(op.anchor)

        emitter.declaration('const', [
          [slot_var, `${fn_var}(${anchor_var}.parentNode, ${anchor_var})`],
        ])
      }

      return true
    }
    case 'MOUNT_IF': {
      const fn = ctx.helper(op.mode === 'exclusive' ? '__mount_if_exclusive' : '__mount_if')
      const branches = op.branches
        .map((b) => `[${b.condition_expr_id !== null ? `() => (${ctx.expr(b.condition_expr_id)})` : 'null'}, ${sp_fn(ctx.uid, b.branch_program_id)}]`)
        .join(', ')

      emitter.line(`${fn}(${reg(op.anchor)}, [${branches}]);`)
      return true
    }
    case 'MOUNT_COMPONENT': {
      const before_arg = ctx.sp.parent_id === null ? 'null' : '$before'
      emitter.line(`const ${reg(op.dst)} = ${sp_fn(ctx.uid, op.program_id)}($parent, ${before_arg}, ${ctx.expr(op.props_expr_id)});`)
      return true
    }
    case 'MOUNT_CALL': {
      const slot_var = reg(op.slot)
      const fn_var = `${slot_var}_fn`
      const anchor_var = reg(op.anchor)

      emitter.declaration('let', [
        [fn_var, ctx.expr(op.factory_expr_id)],
        [slot_var, `${fn_var} ? ${fn_var}(${anchor_var}.parentNode, ${anchor_var}) : null`],
      ])
      return true
    }
    default:
      return null
  }
}

const patch_flow: Step<PatchOp, boolean, CodegenStepCtx> = (op, ctx) => {
  const { emitter } = ctx

  switch (op.op) {
    case 'PATCH_FOR': {
      const fn = ctx.helper(op.mode === 'exclusive' ? '__patch_for_exclusive' : '__patch_for')
      emitter.line(`${fn}(${reg(op.anchor)}, ${ctx.expr(op.collection_expr_id)}, ${sp_fn(ctx.uid, op.item_program_id)}, _dirty);`)
      return true
    }
    case 'PATCH_IF': {
      const fn = ctx.helper(op.mode === 'exclusive' ? '__patch_if_exclusive' : '__patch_if')
      const branches = op.branches
        .map((b) => `[${b.condition_expr_id !== null ? `() => (${ctx.expr(b.condition_expr_id)})` : 'null'}, ${sp_fn(ctx.uid, b.branch_program_id)}]`)
        .join(', ')

      emitter.line(`${fn}(${reg(op.anchor)}, [${branches}], _dirty);`)
      return true
    }
    case 'PATCH_COMPONENT':
      emitter.line(`${reg(op.instruction_register)}(_dirty, ${ctx.expr(op.props_expr_id)});`)
      return true
    case 'PATCH_TARGET': {
      emitter.line(`${reg(op.slot)}?.(_dirty);`)
      return true
    }
    case 'PATCH_MOUNT': {
      const slot_var = reg(op.slot)
      const fn_var = `${slot_var}_fn`
      const next_var = `${slot_var}_next`
      const anchor_var = reg(op.anchor)

      emitter.declaration('const', [[next_var, ctx.expr(op.factory_expr_id)]])
      emitter.if(`${next_var} !== ${fn_var}`, (branch) => {
        branch.line(`${slot_var}?.unmount?.();`)
        branch.line(`${fn_var} = ${next_var};`)
        branch.line(`${slot_var} = ${next_var} ? ${next_var}(${anchor_var}.parentNode, ${anchor_var}) : null;`)
      })
      return true
    }
    default:
      return null
  }
}

const unmount_flow: Step<UnmountOp, boolean, CodegenStepCtx> = (op, ctx) => {
  if (op.op === 'CLEAR_IF') {
    ctx.emitter.line(`${ctx.helper('__unmount_if')}(${reg(op.anchor)}, ${op.mode === 'exclusive'});`)
    return true
  }

  if (op.op === 'CLEAR_FOR') {
    ctx.emitter.line(`${ctx.helper('__unmount_for')}(${reg(op.anchor)}, ${op.mode === 'exclusive'});`)
    return true
  }

  if (op.op === 'UNMOUNT_CALL' || op.op === 'UNMOUNT_SUB' || op.op === 'UNMOUNT_TARGET') {
    ctx.emitter.line(`${reg(op.slot)}?.unmount?.();`)
    return true
  }

  return null
}

export const control_flow_codegen: CodegenPlugin = {
  name: 'control-flow-codegen',
  mount: [mount_flow],
  patch: [patch_flow],
  unmount: [unmount_flow],
}
