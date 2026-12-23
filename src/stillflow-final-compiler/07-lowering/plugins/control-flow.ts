import { ForFlags, IfFlags } from '@/stillflow-final-compiler/00-core/hir.core'
import type { SubProgramId } from '@/stillflow-final-compiler/00-core/lir.types'
import type { FeaturePlugin } from '../plugin'

const reg = (id: number): string => `_r${id}`
const sp_fn = (uid: number, id: number): string => `__sp_${uid}_${id}`

export const control_flow_plugin: FeaturePlugin = {
  name: 'control-flow',
  priority: 10,

  lowering: {
    mount(op, ctx) {
      switch (op.kind) {
        case 'AllocSlot': {
          const r = ctx.subprogram.alloc_reg()
          ctx.set_slot_reg(op.slot, r)
          return true
        }

        case 'MountBranch': {
          const state_reg = ctx.get_slot_reg(op.anchor_slot)
          const excl = (op.flags & IfFlags.IS_EXCLUSIVE) !== 0
          const branches = op.branches.map((b) => ({
            cond_expr_id: b.test ? ctx.lower_expr(b.test) : null,
            sp_id: ctx.lower_subblock('branch', b.body, [], !excl),
          }))

          ctx.subprogram.emit_mount({
            op: 'MOUNT_IF',
            state_reg,
            anchor: null,
            flags: op.flags,
            parent: op.parent_slot !== null ? reg(ctx.get_slot_reg(op.parent_slot)) : '$parent',
            branches,
          })

          return true
        }

        case 'MountCollection': {
          // SoA-циклы перехватываются более приоритетным dom-templates плагином
          if ((op.flags & ForFlags.IS_SOA) !== 0) return false

          const state_reg = ctx.get_slot_reg(op.anchor_slot)
          const item_sp_id = ctx.lower_subblock(
            'loop-item',
            op.item_block,
            [op.item, op.index],
            true // AoS-элементы всегда используют внутренние маркеры вставки
          )

          ctx.subprogram.emit_mount({
            op: 'MOUNT_FOR',
            state_reg,
            anchor: null,
            flags: op.flags,
            collection_expr_id: ctx.lower_expr(op.collection),
            item_sp_id,
            parent: op.parent_slot !== null ? reg(ctx.get_slot_reg(op.parent_slot)) : '$parent'
          })

          return true
        }

        case 'MountDynamic': {
          const state_reg = ctx.get_slot_reg(op.anchor_slot)

          ctx.subprogram.emit_mount({
            op: 'MOUNT_DYNAMIC',
            state_reg,
            anchor: null,
            expr_id: ctx.lower_expr(op.expression),
            parent: '$parent',
            is_exclusive: !op.has_next_sibling,
          })

          return true
        }

        case 'SwitchTarget': {
          const state_reg = ctx.get_slot_reg(op.host_slot)
          const sp_id = ctx.lower_subblock('target', op.body, [], op.has_next_sibling, op.target_id)
          ctx.subprogram.emit_mount({
            op: 'MOUNT_SUBPROGRAM',
            state_reg,
            sp_id,
            parent: null,
            args: [],
          })
          return true
        }

        case 'InvokeRecursive': {
          const state_reg = ctx.get_slot_reg(op.anchor_slot)
          const target_sp_id = ctx.get_function_sp(op.fn)
          const target_fn = sp_fn(ctx.uid, target_sp_id)
          const args_code = op.args.map((a) => ctx.expr_to_code(a)).join(', ')
          const call_args = args_code ? `$p, $b, ${args_code}` : `$p, $b`
          const factory_expr = ctx.program.register_expression(`($p, $b) => ${target_fn}(${call_args})`)

          ctx.subprogram.emit_mount({
            op: 'MOUNT_DYNAMIC',
            state_reg,
            anchor: null,
            expr_id: factory_expr,
            parent: op.parent_slot !== null ? reg(ctx.get_slot_reg(op.parent_slot)) : '$parent',
            is_exclusive: !op.has_next_sibling,
          })

          return true
        }

        default:
          return false
      }
    },

    patch(op, ctx) {
      switch (op.kind) {
        case 'ExecPatch': {
          ctx.subprogram.emit_patch({
            op: 'EXEC_PATCH',
            target_ctx: ctx.symbols.mangle(op.target_ctx),
            expr_id: ctx.lower_expr(op.expression),
            mask: op.mask,
          })
          return true
        }

        case 'PatchRecursive': {
          const state_reg = ctx.get_slot_reg(op.anchor_slot)
          const args = op.args.map((a) => ctx.lower_expr(a))

          ctx.subprogram.emit_patch({
            op: 'PATCH_RECURSIVE',
            state_reg,
            args,
          })

          return true
        }

        case 'PatchBranch': {
          const state_reg = ctx.get_slot_reg(op.anchor_slot)
          const excl = (op.flags & IfFlags.IS_EXCLUSIVE) !== 0
          const branches = op.branches.map((b) => ({
            cond_expr_id: b.test ? ctx.lower_expr(b.test) : null,
            sp_id: ctx.lower_subblock('branch', b.body, [], !excl),
          }))

          ctx.subprogram.emit_patch({
            op: 'PATCH_IF',
            state_reg,
            parent: op.parent_slot !== null ? reg(ctx.get_slot_reg(op.parent_slot)) : '$parent',
            anchor: null,
            flags: op.flags,
            branches,
          })

          return true
        }

        case 'PatchCollection': {
          if ((op.flags & ForFlags.IS_SOA) !== 0) return false

          const state_reg = ctx.get_slot_reg(op.anchor_slot)
          const item_sp_id = ctx.lower_subblock('loop-item', op.item_block, [op.item, op.index], true)

          ctx.subprogram.emit_patch({
            op: 'PATCH_FOR',
            state_reg,
            anchor: null,
            flags: op.flags,
            collection_expr_id: ctx.lower_expr(op.collection),
            parent: op.parent_slot !== null ? reg(ctx.get_slot_reg(op.parent_slot)) : '$parent',
            item_sp_id,
          })
          return true
        }

        case 'PatchDynamic': {
          const state_reg = ctx.get_slot_reg(op.anchor_slot)
          ctx.subprogram.emit_patch({
            op: 'PATCH_DYNAMIC',
            state_reg,
            anchor: null,
            expr_id: ctx.lower_expr(op.expression),
            is_exclusive: !op.has_next_sibling,
          })
          return true
        }

        default:
          return false
      }
    },

    unmount(op, ctx) {
      if (op.kind === 'DisposeSlot') {
        const state_reg = ctx.get_slot_reg(op.slot)
        ctx.subprogram.emit_unmount({ op: 'UNMOUNT_STATE', state_reg })
        return true
      }
      return false
    },
  },

  codegen: {
    mount(op, ctx) {
      const format_sp_factory = (sp_id: SubProgramId): string => {
        const target_sp = ctx.sp_by_id.get(sp_id)!
        const captures = target_sp.captured_params

        if (captures.length === 0) {
          return sp_fn(ctx.uid, sp_id)
        }

        const own = target_sp.own_params
        const params_list = target_sp.needs_before ? ['$p', '$b', ...own] : ['$p', ...own]
        const args_list = [...params_list, ...captures]

        return `(${params_list.join(', ')}) => ${sp_fn(ctx.uid, sp_id)}(${args_list.join(', ')})`
      }

      switch (op.op) {
        case 'MOUNT_IF': {
          const helper = ctx.require_if_helper(op.flags)
          const excl = (op.flags & IfFlags.IS_EXCLUSIVE) !== 0
          const branches_code = op.branches
            .map((b) => {
              const cond = b.cond_expr_id !== null ? `() => ${ctx.expr(b.cond_expr_id)}` : 'null'
              return `[${cond}, ${format_sp_factory(b.sp_id)}]`
            })
            .join(', ')

          const bef_arg = excl ? '' : (ctx.sp.needs_before ? ', $before' : ', null')
          ctx.line(`${reg(op.state_reg)} = ${helper}(null, ${op.parent}${bef_arg}, [${branches_code}]);`)
          return true
        }

        case 'MOUNT_FOR': {
          if ((op.flags & ForFlags.IS_SOA) !== 0) return false
          const helper = ctx.require_for_helper(op.flags)
          const excl = (op.flags & ForFlags.IS_EXCLUSIVE) !== 0
          const bef_arg = excl ? '' : (ctx.sp.needs_before ? ', $before' : ', null')

          ctx.line(
            `${reg(op.state_reg)} = ${helper}(null, ${op.parent}${bef_arg}, ${ctx.expr(op.collection_expr_id)}, ${format_sp_factory(op.item_sp_id)});`
          )
          return true
        }


        case 'MOUNT_DYNAMIC': {
          const helper = ctx.require_runtime_helper(op.is_exclusive ? '__mount_dyn_excl' : '__mount_dyn')

          if (op.is_exclusive) {
            ctx.line(`${reg(op.state_reg)} = ${helper}(${op.parent}, ${ctx.expr(op.expr_id)});`)
          } else {
            const bef_arg = ctx.sp.needs_before ? '$before' : 'null'
            ctx.line(`${reg(op.state_reg)} = ${helper}(${op.parent}, ${bef_arg}, ${ctx.expr(op.expr_id)});`)
          }

          return true
        }

        case 'MOUNT_SUBPROGRAM': {
          const target_sp = ctx.sp_by_id.get(op.sp_id)!
          const parent_arg = op.parent !== null ? reg(op.parent) : '$parent'
          const extra = target_sp.captured_params.length > 0 ? `, ${target_sp.captured_params.join(', ')}` : ''
          ctx.line(`${reg(op.state_reg)} = ${sp_fn(ctx.uid, op.sp_id)}(${parent_arg}${extra});`)
          return true
        }

        default:
          return false
      }
    },

    patch(op, ctx) {
      switch (op.op) {
        case 'EXEC_PATCH':
          ctx.line(`${ctx.expr(op.expr_id)};`)
          ctx.line(`${op.target_ctx}?.(${op.mask});`)
          return true

        case 'PATCH_IF': {
          const helper = ctx.require_if_helper(op.flags)
          const excl = (op.flags & IfFlags.IS_EXCLUSIVE) !== 0
          const bef_arg = excl ? '' : (ctx.sp.needs_before ? ', $before' : ', null')

          ctx.line(`${helper}(${reg(op.state_reg)}, ${op.parent}${bef_arg}, null, _dirty);`)

          return true
        }

        case 'PATCH_FOR': {
          if ((op.flags & ForFlags.IS_SOA) !== 0) return false
          const helper = ctx.require_for_helper(op.flags)
          const excl = (op.flags & ForFlags.IS_EXCLUSIVE) !== 0
          const bef_arg = excl ? '' : (ctx.sp.needs_before ? ', $before' : ', null')

          ctx.line(
            `${reg(op.state_reg)} = ${helper}(${reg(op.state_reg)}, ${op.parent}${bef_arg}, ${ctx.expr(op.collection_expr_id)}, null, _dirty);`
          )
          return true
        }


        case 'PATCH_RECURSIVE': {
          const args_code = op.args.map((a) => ctx.expr(a)).join(', ')
          const update_args = args_code ? `_dirty, ${args_code}` : `_dirty`
          ctx.line(`${reg(op.state_reg)}.u?.(${update_args});`)
          return true
        }

        case 'PATCH_DYNAMIC': {
          const helper = ctx.require_runtime_helper(op.is_exclusive ? '__patch_dyn_excl' : '__patch_dyn')

          ctx.line(`${helper}(${reg(op.state_reg)}, ${ctx.expr(op.expr_id)}, _dirty);`)

          return true
        }

        default:
          return false
      }
    },

    unmount(op, ctx) {
      if (op.op === 'UNMOUNT_STATE') {
        ctx.line(`${reg(op.state_reg)}?.unmount?.();`)
        return true
      }
      return false
    },
  },
}
