import type { CodegenCtx, FeaturePlugin } from '../plugin'

const reg = (id: number): string => `_r${id}`

// Прямые DOM-свойства, которые быстрее и надёжнее обновлять напрямую, чем через setAttribute
const DIRECT_DOM_PROPS = new Set([
  'value',
  'checked',
  'selected',
  'disabled',
  'muted',
  'volume',
  'innerHTML',
  'textContent',
])

function emit_dom_attr_write(
  target_var: string,
  name: string,
  value_code: string,
  ctx: CodegenCtx
): void {
  // 0. Оптимизированные события с кортежем без замыканий: sf:click={[handler, arg]}
  if (name.startsWith('sf:') && name.length > 3) {
    const event_name = name.slice(3).toLowerCase()
    const dispatcher = ctx.require_sf_event(event_name)
    ctx.line(
      `{ const _ev = ${value_code}; ` +
      `${target_var}.$$${event_name} = _ev[0]; ` +
      `${target_var}.$$${event_name}_d = _ev[1]; ` +
      `${target_var}.on${event_name} = ${dispatcher}; }`
    )
    return
  }

  // 1. Обычные обработчики событий: onClick / onclick
  if (name.startsWith('on') && name.length > 2) {
    ctx.line(`${target_var}.${name.toLowerCase()} = ${value_code};`)
    return
  }

  // 2. Класс элемента
  if (name === 'class' || name === 'className') {
    ctx.line(`${target_var}.className = ${value_code} ?? '';`)
    return
  }

  // 3. Прямые DOM-свойства
  if (DIRECT_DOM_PROPS.has(name)) {
    ctx.line(`${target_var}.${name} = ${value_code};`)
    return
  }

  // 4. HTML/SVG-атрибуты
  ctx.line(`${target_var}.setAttribute(${JSON.stringify(name)}, ${value_code});`)
}


export const dom_specifics_plugin: FeaturePlugin = {
  name: 'dom-specifics',
  priority: 10,

  lowering: {
    mount(op, ctx) {
      switch (op.kind) {
        case 'CreateElement': {
          const dst = ctx.get_slot_reg(op.slot)
          const parent = op.parent_slot !== null ? ctx.get_slot_reg(op.parent_slot) : null
          ctx.subprogram.emit_mount({
            op: 'CREATE_ELEMENT',
            dst,
            tag: op.tag,
            parent,
            append: op.parent_slot !== null || !op.has_next_sibling,
          })
          return true
        }

        case 'SetText': {
          const dst = ctx.get_slot_reg(op.slot)
          ctx.subprogram.emit_mount({
            op: 'SET_TEXT',
            dst,
            expr_id: ctx.lower_expr(op.expression)
          })
          return true

        }

        case 'CreateText': {
          const dst = ctx.get_slot_reg(op.slot)
          const parent = op.parent_slot !== null ? ctx.get_slot_reg(op.parent_slot) : null
          ctx.subprogram.emit_mount({
            op: 'CREATE_TEXT',
            dst,
            expr_id: ctx.lower_expr(op.expression),
            parent,
            append: op.parent_slot !== null || !op.has_next_sibling,
          })
          return true
        }

        case 'SetStaticAttr': {
          ctx.subprogram.emit_mount({
            op: 'SET_STATIC_ATTR',
            target: ctx.get_slot_reg(op.slot),
            name: op.name,
            value: op.value,
          })
          return true
        }

        case 'SetExprAttr': {
          ctx.subprogram.emit_mount({
            op: 'SET_EXPR_ATTR',
            target: ctx.get_slot_reg(op.slot),
            name: op.name,
            expr_id: ctx.lower_expr(op.expr),
          })
          return true
        }

        default:
          return false
      }
    },

    patch(op, ctx) {
      if (op.kind === 'PatchAttr') {
        ctx.subprogram.emit_patch({
          op: 'PATCH_ATTR',
          target: ctx.get_slot_reg(op.slot),
          name: op.name,
          expr_id: ctx.lower_expr(op.expression),
        })
        return true
      }

      if (op.kind === 'PatchText') {
        ctx.subprogram.emit_patch({
          op: 'PATCH_TEXT',
          target: ctx.get_slot_reg(op.slot),
          expr_id: ctx.lower_expr(op.expression),
        })
        return true
      }

      return false
    },
  },

  codegen: {
    mount(op, ctx) {
      switch (op.op) {
        case 'SET_TEXT': {
          ctx.line(`${reg(op.dst)}.data = ${ctx.expr(op.expr_id)};`)
          return true
        }

        case 'CREATE_ELEMENT': {
          const parent_var = op.parent !== null ? reg(op.parent) : '$parent'
          ctx.line(`${reg(op.dst)} = document.createElement(${JSON.stringify(op.tag)});`)
          if (op.append || !ctx.sp.needs_before) {
            ctx.line(`${parent_var}.appendChild(${reg(op.dst)});`)
          } else {
            ctx.line(`${parent_var}.insertBefore(${reg(op.dst)}, $before);`)
          }
          return true
        }

        case 'CREATE_TEXT': {
          const parent_var = op.parent !== null ? reg(op.parent) : '$parent'
          ctx.line(`${reg(op.dst)} = document.createTextNode(${ctx.expr(op.expr_id)});`)
          if (op.append || !ctx.sp.needs_before) {
            ctx.line(`${parent_var}.appendChild(${reg(op.dst)});`)
          } else {
            ctx.line(`${parent_var}.insertBefore(${reg(op.dst)}, $before);`)
          }
          return true
        }

        case 'CREATE_ANCHOR': {
          const parent_var = op.parent !== null ? reg(op.parent) : '$parent'
          ctx.line(`${reg(op.dst)} = document.createTextNode('');`)
          if (op.append || !ctx.sp.needs_before) {
            ctx.line(`${parent_var}.appendChild(${reg(op.dst)});`)
          } else {
            ctx.line(`${parent_var}.insertBefore(${reg(op.dst)}, $before);`)
          }
          return true
        }

        case 'SET_STATIC_ATTR': {
          if (op.value === false) return true
          if (op.value === true) {
            ctx.line(`${reg(op.target)}.setAttribute(${JSON.stringify(op.name)}, '');`)
          } else {
            emit_dom_attr_write(reg(op.target), op.name, JSON.stringify(op.value), ctx)
          }
          return true
        }

        case 'SET_EXPR_ATTR': {
          emit_dom_attr_write(reg(op.target), op.name, ctx.expr(op.expr_id), ctx)
          return true
        }

        default:
          return false
      }
    },

    patch(op, ctx) {
      if (op.op === 'PATCH_ATTR') {
        if (op.name.startsWith('sf:')) {
          return true
        }

        emit_dom_attr_write(reg(op.target), op.name, ctx.expr(op.expr_id), ctx)
        return true
      }

      if (op.op === 'PATCH_TEXT') {
        ctx.line(`${reg(op.target)}.data = ${ctx.expr(op.expr_id)};`)
        return true
      }

      return false
    },

    unmount(op, ctx) {
      if (op.op === 'REMOVE_NODE') {
        ctx.line(`${reg(op.target)}.remove();`)
        return true
      }

      return false
    },
  },
}
