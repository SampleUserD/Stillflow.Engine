import {
  DynamicElement,
  StaticElement,
  Step,
  guard,
  pipe,
} from '@/stillflow-new-compiler/00-00-shared'
import { MountOp, PatchOp } from '@/stillflow-new-compiler/00-00-shared/types'
import { CodegenPlugin, CodegenStepCtx, define_target } from '@/stillflow-new-compiler/00-00-shared/target'
import { LoweringContext, LoweringPlugin } from '@/stillflow-new-compiler/04-00-lowering/core'
import { control_flow_plugin } from '@/stillflow-new-compiler/04-00-lowering/plugins/control-flow'
import { control_flow_codegen } from '@/stillflow-new-compiler/05-00-codegen/plugins/control-flow'

// Хелпер: достаёт выражение для атрибута (будь то статическая строка/число или {expr})
function get_attr_expr_id(
  node: StaticElement | DynamicElement,
  attr_name: string,
  fallback: string,
  ctx: LoweringContext
): number {
  if (node.kind === 'dynamic-element' && node.dynamic_attributes[attr_name]) {
    return ctx.program.register_expression(node.dynamic_attributes[attr_name])
  }

  const stat = node.static_attributes[attr_name]
  if (stat !== undefined) {
    // Если число — оставляем числом, иначе оборачиваем в строку JSON
    const code = /^-?\d+(\.\d+)?$/.test(stat) ? stat : JSON.stringify(stat)
    return ctx.program.register_raw_babel_expression({ type: 'Identifier', name: code } as any)
  }

  return ctx.program.register_raw_babel_expression({ type: 'Identifier', name: fallback } as any)
}

// 1. Lowering-плагин для <rect>
const canvas_shapes_lowering: LoweringPlugin = {
  name: 'canvas-shapes',
  rules: [
    {
      name: 'canvas-rect',
      priority: 100,
      step: pipe(
        guard(
          (n): n is StaticElement | DynamicElement =>
            (n.kind === 'static-element' || n.kind === 'dynamic-element') && n.tag === 'rect'
        ),
        (node, ctx) => {
          const x = get_attr_expr_id(node, 'x', '0', ctx)
          const y = get_attr_expr_id(node, 'y', '0', ctx)
          const width = get_attr_expr_id(node, 'width', '100', ctx)
          const height = get_attr_expr_id(node, 'height', '100', ctx)
          const fill = get_attr_expr_id(node, 'fill', '"#000000"', ctx)

          const verdict = ctx.program.tables.verdicts.get(node.id)
          const mask = verdict?.dirty_mask ?? 0

          ctx.subprogram.emit_mount({ op: 'CANVAS_RECT', x, y, width, height, fill })

          ctx.subprogram.emit_guarded_patch(mask, [
            { op: 'PATCH_CANVAS_RECT', x, y, width, height, fill },
          ])

          return null
        }
      ),
    },
  ],
}

// 2. Codegen-плагин для <rect> (рисует в $parent, который является CanvasRenderingContext2D)
const emit_rect_draw = (
  op: Extract<MountOp, { op: 'CANVAS_RECT' }> | Extract<PatchOp, { op: 'PATCH_CANVAS_RECT' }>,
  ctx: CodegenStepCtx
) => {
  ctx.emitter.line(`$parent.fillStyle = ${ctx.expr(op.fill)};`)
  ctx.emitter.line(
    `$parent.fillRect(${ctx.expr(op.x)}, ${ctx.expr(op.y)}, ${ctx.expr(op.width)}, ${ctx.expr(op.height)});`
  )
}

const mount_canvas_rect: Step<MountOp, boolean, CodegenStepCtx> = (op, ctx) => {
  if (op.op !== 'CANVAS_RECT') return null
  emit_rect_draw(op, ctx)
  return true
}

const patch_canvas_rect: Step<PatchOp, boolean, CodegenStepCtx> = (op, ctx) => {
  if (op.op !== 'PATCH_CANVAS_RECT') return null
  emit_rect_draw(op, ctx)
  return true
}

const canvas_shapes_codegen: CodegenPlugin = {
  name: 'canvas-shapes-codegen',
  mount: [mount_canvas_rect],
  patch: [patch_canvas_rect],
}

// 3. Собираем полноценный таргет!
export const new_target_canvas = define_target({
  name: 'canvas',
  lowering: [canvas_shapes_lowering, control_flow_plugin],
  codegen: [canvas_shapes_codegen, control_flow_codegen],
})
