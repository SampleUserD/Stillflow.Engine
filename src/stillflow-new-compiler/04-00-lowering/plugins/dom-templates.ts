import { types } from '@babel/core'
import {
  DesugaringNode,
  DynamicElement,
  DynamicText,
  ExpressionNode,
  HIRNode,
  RegId,
  SoALoop,
  guard,
  pipe,
} from '@/stillflow-new-compiler/00-00-shared'
import { SoAColumnMeta, SoAListEventMeta } from '@/stillflow-new-compiler/05-00-codegen/plugins/dom-templates'
import { NavStep } from '@/stillflow-new-compiler/00-00-shared/types'
import { substitute_babel_expression } from '@/stillflow-new-compiler/03-01-inlining'
import { extract_references_from_expression } from '@/stillflow-new-compiler/02-01-analysis/extract-refs'
import { LoweringContext, LoweringPlugin, attach_register } from '../core'
import { bind_dynamic_element_props } from './dom-dynamic'

export function can_clone_desugared(node: DesugaringNode): boolean {
  if (node.kind === 'static-text' || node.kind === 'dynamic-text') {
    return true
  }

  if (node.kind === 'static-element' || node.kind === 'dynamic-element') {
    return node.children.every(can_clone_desugared)
  }

  return false
}

interface DynamicBinding {
  readonly path: readonly number[]
  readonly node: DynamicText | DynamicElement
}

function serialize_cloneable_tree(node: DesugaringNode): {
  html: string
  bindings: DynamicBinding[]
  sibling_counts: ReadonlyMap<string, number>
} {
  const bindings: DynamicBinding[] = []
  const sibling_counts = new Map<string, number>()

  const visit_node = (
    current: DesugaringNode,
    path: readonly number[],
    children: readonly DesugaringNode[]
  ): string => {
    if (current.kind === 'static-text') {
      return current.value
    }

    if (current.kind === 'dynamic-text') {
      if (children.length <= 1) {
        bindings.push({ path, node: current })
        return ' '
      } else {
        const text_path = [...path.slice(0, -1), path[path.length - 1] + 1]
        bindings.push({ path: text_path, node: current })
        return '<!----> <!---->'
      }
    }

    if (current.kind === 'static-element' || current.kind === 'dynamic-element') {
      let serialized_attributes = String()

      for (const [key, value] of Object.entries(current.static_attributes)) {
        serialized_attributes += ` ${key}="${value.replace(/"/g, '&quot;')}"`
      }

      if (current.kind === 'dynamic-element') {
        bindings.push({ path, node: current })
      }

      let inner_html = String()
      let dom_index = 0

      for (let index = 0; index < current.children.length; index++) {
        const child = current.children[index]
        inner_html += visit_node(child, [...path, dom_index], current.children)

        if (child.kind === 'dynamic-text') {
          dom_index += current.children.length <= 1 ? 1 : 3
        } else {
          dom_index += 1
        }
      }

      sibling_counts.set(path.join('.'), dom_index)

      return `<${current.tag}${serialized_attributes}>${inner_html}</${current.tag}>`
    }

    return String()
  }

  if (node.kind === 'static-element' || node.kind === 'dynamic-element') {
    return {
      html: visit_node(node, [], node.children),
      bindings,
      sibling_counts,
    }
  }

  if (node.kind === 'dynamic-text' || node.kind === 'static-text') {
    return {
      html: visit_node(node, [], []),
      bindings,
      sibling_counts,
    }
  }

  return {
    html: String(),
    bindings,
    sibling_counts,
  }
}

function rebind_index_expression(expr_node: ExpressionNode, ctx: LoweringContext): number {
  const subs = new Map<string, HIRNode>([
    ['$index', { id: ctx.ids.next(), kind: 'expression', expression: types.identifier('$i') }],
  ])

  const rewritten = substitute_babel_expression(expr_node.expression, subs, ctx as any)

  return ctx.program.register_raw_babel_expression(rewritten)
}

function build_and_emit_trie(
  root_reg: RegId,
  bindings: readonly DynamicBinding[],
  sibling_counts: ReadonlyMap<string, number>,
  emit_child_at: (register: RegId, base: RegId, steps: NavStep[]) => void,
  alloc_reg: () => RegId
): Map<DynamicBinding, RegId> {
  interface Node {
    dom_index: number
    parent_path_key: string
    bindings: DynamicBinding[]
    children: Map<number, Node>
  }

  const root: Node = { dom_index: 0, parent_path_key: '', bindings: [], children: new Map() }

  for (const b of bindings) {
    let curr = root
    for (let i = 0; i < b.path.length; i++) {
      const idx = b.path[i]
      let next = curr.children.get(idx)
      if (!next) {
        next = {
          dom_index: idx,
          parent_path_key: b.path.slice(0, i).join('.'),
          bindings: [],
          children: new Map(),
        }
        curr.children.set(idx, next)
      }
      curr = next
    }
    curr.bindings.push(b)
  }

  const result = new Map<DynamicBinding, RegId>()

  const traverse = (node: Node, base_reg: RegId, pending_steps: NavStep[]): RegId => {
    const is_target = node.bindings.length > 0
    const is_branch = node.children.size > 1
    let current_reg = base_reg
    let next_pending = pending_steps

    if ((is_target || is_branch) && pending_steps.length > 0) {
      current_reg = alloc_reg()
      emit_child_at(current_reg, base_reg, pending_steps)
      next_pending = []
    }

    for (const b of node.bindings) {
      result.set(b, current_reg)
    }

    if (node.children.size === 0) {
      return current_reg
    }

    const sorted = Array.from(node.children.values()).sort((a, b) => a.dom_index - b.dom_index)
    const total = sibling_counts.get(sorted[0].parent_path_key) ?? (sorted[sorted.length - 1].dom_index + 1)

    let prev_idx = -1
    let prev_reg: RegId | null = null

    for (const child of sorted) {
      const idx = child.dom_index
      const cost_start = idx + 1
      const cost_end = total - idx
      const cost_prev = prev_reg !== null ? idx - prev_idx : Infinity
      const min_cost = Math.min(cost_start, cost_end, cost_prev)

      let child_reg: RegId

      if (min_cost === cost_prev && prev_reg !== null) {
        child_reg = traverse(child, prev_reg, [{ direction: 'next', count: idx - prev_idx }])
      } else if (min_cost === cost_start) {
        child_reg = traverse(child, current_reg, [...next_pending, { direction: 'first', count: idx }])
      } else {
        child_reg = traverse(child, current_reg, [...next_pending, { direction: 'last', count: total - 1 - idx }])
      }

      if (child.bindings.length > 0 || child.children.size > 1) {
        prev_idx = idx
        prev_reg = child_reg
      }
    }

    return current_reg
  }

  traverse(root, root_reg, [])

  return result
}

function resolve_loop_boundary(boundary: 'container' | 'anchor', ctx: LoweringContext) {
  if (boundary === 'container' && ctx.parent_reg !== null) {
    return { mode: 'exclusive' as const, anchor: ctx.parent_reg }
  }

  const anchor = ctx.subprogram.alloc_reg()
  ctx.subprogram.emit_mount({ op: 'CREATE_ANCHOR', dst: anchor })
  attach_register(anchor, ctx)
  return { mode: 'anchored' as const, anchor }
}

export const templates_plugin: LoweringPlugin = {
  name: 'templates-baking',
  rules: [
    {
      name: 'cloneable-subtree',
      priority: 100,
      step: pipe(
        guard((n): n is DesugaringNode => can_clone_desugared(n)),
        (node, ctx: LoweringContext): RegId => {
          const { html, bindings, sibling_counts } = serialize_cloneable_tree(node)
          const template_id = ctx.program.register_template(html)
          const root_reg = ctx.subprogram.alloc_reg()

          ctx.subprogram.emit_mount({ op: 'CLONE_TEMPLATE', destination: root_reg, template_id })

          const reg_map = build_and_emit_trie(
            root_reg,
            bindings,
            sibling_counts,
            (dst, src, steps) => ctx.subprogram.emit_mount({ op: 'CHILD_AT', dst, src, steps }),
            () => ctx.subprogram.alloc_reg()
          )

          for (const binding of bindings) {
            const target_reg = reg_map.get(binding) || root_reg

            if (binding.node.kind === 'dynamic-text') {
              const expr_id = ctx.program.register_expression(binding.node.value)
              ctx.subprogram.emit_mount({ op: 'SET_TEXT', target: target_reg, expr_id })
              ctx.subprogram.emit_guarded_patch(binding.node.dirty_mask, [
                { op: 'PATCH_TEXT', target: target_reg, expr_id },
              ])
            } else {
              bind_dynamic_element_props(target_reg, binding.node, ctx)
            }
          }

          return attach_register(root_reg, ctx)
        }
      ),
    },
    {
      name: 'soa-loop-baking',
      priority: 100,
      step: pipe(
        guard((n): n is SoALoop => n.kind === 'soa-loop'),
        (node, ctx: LoweringContext): RegId => {
          const { mode, anchor } = resolve_loop_boundary(node.boundary, ctx)
          const collection_expr_id = ctx.program.register_expression(node.source)

          if (node.body.length !== 1 || !can_clone_desugared(node.body[0])) {
            const child_sp = ctx.program.create_subprogram('for_item', ctx.subprogram.id)
            child_sp.set_param_names(['$it', '$index'])
            ctx.lower_many(node.body, { ...ctx, subprogram: child_sp, parent_reg: null })

            ctx.subprogram.emit_mount({ op: 'MOUNT_FOR', mode, anchor, collection_expr_id, item_program_id: child_sp.id })
            ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
              { op: 'PATCH_FOR', mode, anchor, collection_expr_id, item_program_id: child_sp.id },
            ])
            ctx.subprogram.emit_unmount({ op: 'CLEAR_FOR', mode, anchor })

            return anchor
          }

          const driver_sp = ctx.program.create_subprogram('soa_driver' as any, ctx.subprogram.id)
          const { html, bindings, sibling_counts } = serialize_cloneable_tree(node.body[0])
          const template_id = ctx.program.register_template(html)
          const root_reg = driver_sp.alloc_reg()

          driver_sp.emit_mount({ op: 'CLONE_TEMPLATE', destination: root_reg, template_id })

          const reg_map = build_and_emit_trie(
            root_reg,
            bindings,
            sibling_counts,
            (dst, src, steps) => driver_sp.emit_mount({ op: 'CHILD_AT', dst, src, steps }),
            () => driver_sp.alloc_reg()
          )

          const columns: SoAColumnMeta[] = []
          const list_events: SoAListEventMeta[] = []
          const col_regs: RegId[] = []
          let event_slot = 0

          const loop_analysis = ctx.soa_masks.get(node.id)
          const masks: Record<string, number> = { ...(loop_analysis?.item_masks ?? {}) }

          function resolve_column_mask(expr: ExpressionNode, fallback: number): number {
            if (!loop_analysis) {
              return fallback
            }

            let mask = 0

            for (const ref of extract_references_from_expression(expr.expression)) {
              if (ref === '$index') continue

              if (ref.startsWith('$it.')) {
                const bit = loop_analysis.item_trie.get_invalidation_mask(ref.slice(4).split('.'))

                if (bit === -1) {
                  return -1
                }

                mask |= bit
              } else {
                const ext = ctx.bitmask_trie.get_invalidation_mask(ref.split('.'))

                if (ext === -1) {
                  return -1
                }

                mask |= ext
              }
            }

            return mask > 0 ? mask : fallback
          }

          for (const binding of bindings) {
            const target_reg = reg_map.get(binding) || root_reg

            if (binding.node.kind === 'dynamic-text') {
              const mount_expr_id = ctx.program.register_expression(binding.node.value)
              const patch_expr_id = rebind_index_expression(binding.node.value, ctx)

              driver_sp.emit_mount({ op: 'SET_TEXT', target: target_reg, expr_id: mount_expr_id })

              col_regs.push(target_reg)
              columns.push({
                kind: 'text',
                expr_id: patch_expr_id,
                dirty_mask: resolve_column_mask(binding.node.value, binding.node.dirty_mask),
                is_root: target_reg === root_reg,
              })
            } else {
              for (const [name, expr_node] of Object.entries(binding.node.dynamic_attributes)) {
                const mount_expr_id = ctx.program.register_expression(expr_node)
                const patch_expr_id = rebind_index_expression(expr_node, ctx)
                const verdict = ctx.verdicts.get(expr_node.id)

                driver_sp.emit_mount({ op: 'SET_DYN_ATTR', target: target_reg, name, expr_id: mount_expr_id })

                col_regs.push(target_reg)
                columns.push({
                  kind: 'attr',
                  attr_name: name,
                  expr_id: patch_expr_id,
                  dirty_mask: resolve_column_mask(expr_node, verdict?.dirty_mask ?? 0),
                  is_root: target_reg === root_reg,
                })
              }

              for (const [raw_name, handler_node] of Object.entries(binding.node.events)) {
                const event_name = raw_name.toLowerCase()
                const handler_expr_id = ctx.program.register_expression(handler_node.handler)
                const payload_expr_id =
                  handler_node.payload !== undefined ? ctx.program.register_expression(handler_node.payload) : undefined
                const prop_name = `__sf_${event_name}_${event_slot++}`

                list_events.push({
                  event_name,
                  prop_name,
                  handler_expr_id,
                  payload_expr_id,
                  target_reg,
                })
              }
            }
          }

          driver_sp.set_soa_meta({ root_reg, col_regs, columns, list_events, masks })

          ctx.subprogram.emit_mount({
            op: 'MOUNT_FOR',
            mode,
            anchor,
            collection_expr_id,
            item_program_id: driver_sp.id,
          })

          for (const ev of list_events) {
            ctx.subprogram.emit_mount({
              op: 'BIND_EVENT',
              target: anchor,
              event_name: ev.event_name,
              handler_expr_id: -1,
              delegated: true,
              list_prop: ev.prop_name,
            })
          }

          ctx.subprogram.emit_guarded_patch(node.dirty_mask, [
            { op: 'PATCH_FOR', mode, anchor, collection_expr_id, item_program_id: driver_sp.id },
          ])
          ctx.subprogram.emit_unmount({ op: 'CLEAR_FOR', mode, anchor })

          return anchor
        }
      ),
    },
  ],
}
