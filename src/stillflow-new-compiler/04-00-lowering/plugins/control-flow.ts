import { types } from '@babel/core'
import {
  AoSLoop,
  BranchBlock,
  DesugaringNode,
  HoistingScope,
  LocalScope,
  MountCall,
  RegId,
  SubroutineCall,
  TargetBoundary,
  guard,
  pipe,
} from '@/stillflow-new-compiler/00-00-shared'
import { LoweringContext, LoweringPlugin, attach_register } from '../core'

export function resolve_boundary(boundary: 'container' | 'anchor', ctx: LoweringContext) {
  if (boundary === 'container' && ctx.parent_reg !== null) {
    return { mode: 'exclusive' as const, anchor: ctx.parent_reg }
  }

  const anchor = ctx.subprogram.alloc_reg()

  ctx.subprogram.emit_mount({ op: 'CREATE_ANCHOR', dst: anchor })

  attach_register(anchor, ctx)

  return { mode: 'anchored' as const, anchor }
}

function compile_child_subprogram(kind: 'for_item' | 'if_branch', body: readonly DesugaringNode[], ctx: LoweringContext): number {
  const child_sp = ctx.program.create_subprogram(kind, ctx.subprogram.id)

  if (kind === 'for_item') {
    child_sp.set_param_names(['$it', '$index'])
  }

  ctx.lower_many(body, { ...ctx, subprogram: child_sp, parent_reg: null })

  return child_sp.id
}

export const control_flow_plugin: LoweringPlugin = {
  name: 'control-flow',
  rules: [
    {
      name: 'aos-loop',
      priority: 50,
      step: pipe(
        guard((n): n is AoSLoop => n.kind === 'aos-loop'),
        (node, ctx) => {
          const { mode, anchor } = resolve_boundary(node.boundary, ctx)
          const collection_expr_id = ctx.program.register_expression(node.source)
          const item_program_id = compile_child_subprogram('for_item', node.body, ctx)

          ctx.subprogram.emit_mount({ op: 'MOUNT_FOR', mode, anchor, collection_expr_id, item_program_id })
          ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
            { op: 'PATCH_FOR', mode, anchor, collection_expr_id, item_program_id },
          ])
          ctx.subprogram.emit_unmount({ op: 'CLEAR_FLOW', mode, anchor })

          return anchor
        }
      ),
    },
    {
      name: 'branch-block',
      priority: 50,
      step: pipe(
        guard((n): n is BranchBlock => n.kind === 'branch-block'),
        (node, ctx) => {
          const { mode, anchor } = resolve_boundary(node.boundary, ctx)
          const branches = node.branches.map((branch) => ({
            condition_expr_id: branch.condition ? ctx.program.register_expression(branch.condition) : null,
            branch_program_id: compile_child_subprogram('if_branch', branch.body, ctx),
          }))

          ctx.subprogram.emit_mount({ op: 'MOUNT_IF', mode, anchor, branches })
          ctx.subprogram.emit_guarded_patch(node.dirty_mask, [{ op: 'PATCH_IF', mode, anchor, branches }])
          ctx.subprogram.emit_unmount({ op: 'CLEAR_FLOW', mode, anchor })

          return anchor
        }
      ),
    },
    {
      name: 'local-scope',
      priority: 50,
      step: pipe(
        guard((n): n is LocalScope => n.kind === 'local-scope'),
        (node, ctx) => {
          ctx.lower_many(node.body, ctx)

          return null
        }
      ),
    },
    {
      name: 'hoisting-scope',
      priority: 50,
      step: pipe(
        guard((n): n is HoistingScope => n.kind === 'hoisting-scope'),
        (node, ctx) => {
          ctx.subprogram.add_hoisted(
            node.bindings.map((b) => ({
              name: b.name,
              initializer: ctx.program.register_expression(b.initializer),
            }))
          )

          ctx.lower_many(node.body, ctx)

          return null
        }
      ),
    },
    {
      name: 'subroutine-call',
      priority: 50,
      step: pipe(
        guard((n): n is SubroutineCall => n.kind === 'subroutine-call'),
        (node, ctx) => {
          let target_sp_id = ctx.program.get_recursive_sp(node.target)

          if (target_sp_id === undefined) {
            const target_hir = ctx.desugared_components.get(node.target)
            if (target_hir === undefined) return null

            const target_sp = ctx.program.create_subprogram('recursive_component', ctx.subprogram.id)
            target_sp.set_param_names(Object.keys(node.arguments))
            target_sp_id = target_sp.id
            ctx.program.register_recursive_sp(node.target, target_sp_id)

            ctx.lower_single(target_hir, { ...ctx, subprogram: target_sp, parent_reg: null })
          }

          const arg_exprs = Object.values(node.arguments).map((v) =>
            v.kind === 'expression' ? v.expression : types.stringLiteral(v.kind === 'text' ? v.text : '')
          )
          const props_expr_id =
            arg_exprs.length > 0
              ? ctx.program.register_raw_babel_expression(
                arg_exprs.length === 1 ? arg_exprs[0] : types.sequenceExpression(arg_exprs)
              )
              : -1

          const dst = ctx.subprogram.alloc_reg()
          const mask = ctx.program.tables.verdicts.get(node.id)?.dirty_mask ?? 0

          ctx.subprogram.emit_mount({ op: 'MOUNT_COMPONENT', dst, program_id: target_sp_id, props_expr_id })
          ctx.subprogram.emit_guarded_patch(mask, [
            { op: 'PATCH_COMPONENT', instruction_register: dst, program_id: target_sp_id, props_expr_id },
          ])
          ctx.subprogram.emit_unmount({ op: 'UNMOUNT_SUB', slot: dst })

          return dst
        }
      ),
    },
    {
      name: 'mount-call',
      priority: 50,
      step: pipe(
        guard((n): n is MountCall => n.kind === 'mount-call'),
        (node, ctx) => {
          const slot = ctx.subprogram.alloc_reg()
          const { anchor } = resolve_boundary('anchor', ctx)
          const source_id = ctx.program.register_expression(node.value)
          const mask = ctx.program.tables.verdicts.get(node.id)?.dirty_mask ?? 0

          ctx.subprogram.emit_mount({ op: 'MOUNT_CALL', anchor, factory_expr_id: source_id, slot })

          ctx.subprogram.emit_guarded_patch(mask, [
            { op: 'PATCH_MOUNT', anchor, factory_expr_id: source_id, slot },
          ])

          ctx.subprogram.emit_unmount({ op: 'UNMOUNT_CALL', slot })

          return anchor
        }
      ),
    },
    {
      name: 'target-boundary',
      priority: 50,
      step: pipe(
        guard((n): n is TargetBoundary => n.kind === 'target-boundary'),
        (node, ctx) => {
          const { anchor } = resolve_boundary('anchor', ctx)
          const slot = ctx.subprogram.alloc_reg()

          const child_sp = ctx.program.create_subprogram('target_boundary', ctx.subprogram.id)

          child_sp.set_target_id(node.target_id)

          const target_steps = ctx.get_target_lower(node.target_id)
          const context_expr_id = node.context_expression ? ctx.program.register_expression(node.context_expression) : undefined

          target_steps.lower_many(node.body, {
            ...ctx,
            subprogram: child_sp,
            parent_reg: null,
            lower_single: target_steps.lower_single,
            lower_many: target_steps.lower_many,
          })

          ctx.subprogram.emit_mount({
            op: 'MOUNT_TARGET',
            anchor,
            slot,
            subprogram_id: child_sp.id,
            context_expr_id
          })

          ctx.subprogram.emit_guarded_patch(node.dirty_mask, [{ op: 'PATCH_TARGET', slot }])

          ctx.subprogram.emit_unmount({ op: 'UNMOUNT_TARGET', slot })

          return anchor
        }
      ),
    }
  ],
}
