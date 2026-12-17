import {
  DynamicElement,
  DynamicText,
  RegId,
  StaticElement,
  StaticText,
  guard,
  pipe,
} from '@/stillflow-new-compiler/00-00-shared'
import { LoweringContext, LoweringPlugin, attach_register } from '../core'

const DELEGATABLE_EVENTS = new Set([
  'click', 'dblclick', 'input', 'change', 'keydown', 'keyup',
  'mousedown', 'mouseup', 'pointerdown', 'pointerup',
])

export function bind_dynamic_element_props(target: RegId, el: DynamicElement, ctx: LoweringContext): void {
  const verdict = ctx.program.tables.verdicts.get(el.id)
  const mask = verdict?.dirty_mask ?? 0

  for (const [name, expr_node] of Object.entries(el.dynamic_attributes)) {
    const expr_id = ctx.program.register_expression(expr_node)

    ctx.subprogram.emit_mount({ op: 'SET_DYN_ATTR', target, name, expr_id })
    ctx.subprogram.emit_guarded_patch(mask, [{ op: 'PATCH_ATTR', target, name, expr_id }])
  }

  for (const [event_name, handler_node] of Object.entries(el.events)) {
    const handler_expr_id = ctx.program.register_expression(handler_node.handler)
    const payload_expr_id =
      handler_node.payload !== undefined ? ctx.program.register_expression(handler_node.payload) : undefined

    ctx.subprogram.emit_mount({
      op: 'BIND_EVENT',
      target,
      event_name,
      handler_expr_id,
      payload_expr_id,
      delegated: DELEGATABLE_EVENTS.has(event_name),
    })
  }
}

export const dynamic_elements_plugin: LoweringPlugin = {
  name: 'dynamic-elements',
  rules: [
    {
      name: 'static-text',
      priority: 10,
      step: pipe(
        guard((n): n is StaticText => n.kind === 'static-text'),
        (node, ctx) => {
          const dst = ctx.subprogram.alloc_reg()

          ctx.subprogram.emit_mount({ op: 'CREATE_STATIC_TEXT', dst, text: node.value })

          return attach_register(dst, ctx)
        }
      ),
    },
    {
      name: 'dynamic-text',
      priority: 10,
      step: pipe(
        guard((n): n is DynamicText => n.kind === 'dynamic-text'),
        (node, ctx) => {
          const dst = ctx.subprogram.alloc_reg()
          const expr_id = ctx.program.register_expression(node.value)

          ctx.subprogram.emit_mount({ op: 'CREATE_DYN_TEXT', dst, expr_id })
          ctx.subprogram.emit_guarded_patch(node.dirty_mask, [{ op: 'PATCH_TEXT', target: dst, expr_id }])

          return attach_register(dst, ctx)
        }
      ),
    },
    {
      name: 'static-element',
      priority: 10,
      step: pipe(
        guard((n): n is StaticElement => n.kind === 'static-element'),
        (node, ctx) => {
          const dst = ctx.subprogram.alloc_reg()

          ctx.subprogram.emit_mount({ op: 'CREATE_EL', dst, tag: node.tag })

          for (const [name, value] of Object.entries(node.static_attributes)) {
            ctx.subprogram.emit_mount({ op: 'SET_STATIC_ATTR', target: dst, name, value })
          }

          const register = attach_register(dst, ctx)

          ctx.lower_many(node.children, { ...ctx, parent_reg: dst })

          return register
        }
      ),
    },
    {
      name: 'dynamic-element',
      priority: 10,
      step: pipe(
        guard((n): n is DynamicElement => n.kind === 'dynamic-element'),
        (node, ctx) => {
          const dst = ctx.subprogram.alloc_reg()

          ctx.subprogram.emit_mount({ op: 'CREATE_EL', dst, tag: node.tag })

          for (const [name, value] of Object.entries(node.static_attributes)) {
            ctx.subprogram.emit_mount({ op: 'SET_STATIC_ATTR', target: dst, name, value })
          }

          const register = attach_register(dst, ctx)

          bind_dynamic_element_props(dst, node, ctx)
          ctx.lower_many(node.children, { ...ctx, parent_reg: dst })

          return register
        }
      ),
    },
  ],
}
