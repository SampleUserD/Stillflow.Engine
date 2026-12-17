import { Step } from '@/stillflow-new-compiler/00-00-shared'
import { MountOp, PatchOp, UnmountOp } from '@/stillflow-new-compiler/00-00-shared/types'
import { CodeEmitter } from '@/stillflow-new-compiler/00-00-shared/dsl'
import { CodegenPlugin, CodegenStepCtx, reg } from '@/stillflow-new-compiler/00-00-shared/target'

const DIRECT_DOM_PROPS: Record<string, string> = {
  class: 'className',
  classname: 'className',
  for: 'htmlFor',
  htmlfor: 'htmlFor',
  value: 'value',
  checked: 'checked',
  disabled: 'disabled',
  selected: 'selected',
  type: 'type',
  id: 'id',
  href: 'href',
  src: 'src',
  title: 'title',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
}

export function emit_prop_assign(emitter: CodeEmitter, target_expr: string, attr_name: string, val_expr: string): void {
  const prop = DIRECT_DOM_PROPS[attr_name.toLowerCase()]

  if (prop !== undefined) {
    emitter.line(`${target_expr}.${prop} = ${val_expr};`)
  } else {
    emitter.line(`${target_expr}.setAttribute(${JSON.stringify(attr_name)}, ${val_expr});`)
  }
}

const mount_dom_node: Step<MountOp, boolean, CodegenStepCtx> = (op, ctx) => {
  const { emitter } = ctx

  switch (op.op) {
    case 'CREATE_EL':
      emitter.line(`const ${reg(op.dst)} = document.createElement(${JSON.stringify(op.tag)});`)
      return true
    case 'CREATE_STATIC_TEXT':
      emitter.line(`const ${reg(op.dst)} = document.createTextNode(${JSON.stringify(op.text)});`)
      return true
    case 'CREATE_DYN_TEXT':
      emitter.line(`const ${reg(op.dst)} = document.createTextNode(${ctx.expr(op.expr_id)});`)
      return true
    case 'CREATE_ANCHOR':
      emitter.line(`const ${reg(op.dst)} = document.createComment("");`)
      return true
    case 'APPEND':
      emitter.line(`${reg(op.parent)}.appendChild(${reg(op.child)});`)
      return true
    case 'INSERT_ROOT':
      emitter.line(`$parent.insertBefore(${reg(op.instruction_register)}, $before);`)
      return true
    case 'SET_STATIC_ATTR':
      emit_prop_assign(emitter, reg(op.target), op.name, JSON.stringify(op.value))
      return true
    case 'SET_DYN_ATTR':
      emit_prop_assign(emitter, reg(op.target), op.name, ctx.expr(op.expr_id))
      return true
    case 'SET_TEXT':
    case 'PATCH_TEXT':
      emitter.line(`${reg(op.target)}.data = ${ctx.expr(op.expr_id)};`)
      return true
    case 'BIND_EVENT':
      if (op.list_prop) {
        if (op.payload_expr_id !== undefined) {
          emitter.line(`${reg(op.target)}.${op.list_prop}_argument = ${ctx.expr(op.payload_expr_id)};`)
        }
        emitter.line(`${ctx.helper('__delegate_list')}(${reg(op.target)}, ${JSON.stringify(op.event_name)}, ${JSON.stringify(op.list_prop)});`)
        return true
      }

      if (op.delegated) {
        if (op.payload_expr_id !== undefined) {
          emitter.line(`${reg(op.target)}.__sf_${op.event_name}_argument = ${ctx.expr(op.payload_expr_id)};`)
        }
        emitter.line(`${ctx.helper('__delegate')}(${reg(op.target)}, ${JSON.stringify(op.event_name)}, ${ctx.expr(op.handler_expr_id)});`)
        return true
      }

      emitter.line(`${reg(op.target)}.addEventListener(${JSON.stringify(op.event_name)}, ${ctx.expr(op.handler_expr_id)});`)
      return true
    default:
      return null
  }
}

const patch_dom_node: Step<PatchOp, boolean, CodegenStepCtx> = (op, ctx) => {
  const { emitter } = ctx

  switch (op.op) {
    case 'PATCH_TEXT':
      emitter.line(`${reg(op.target)}.data = ${ctx.expr(op.expr_id)};`)
      return true
    case 'PATCH_ATTR':
      emit_prop_assign(emitter, reg(op.target), op.name, ctx.expr(op.expr_id))
      return true
    case 'PATCH_SPREAD':
      emitter.line(`${ctx.helper('__patch_spread')}(${reg(op.target)}, ${ctx.expr(op.expr_id)});`)
      return true
    default:
      return null
  }
}

const unmount_dom_node: Step<UnmountOp, boolean, CodegenStepCtx> = (op, ctx) => {
  if (op.op === 'REMOVE_NODE') {
    ctx.emitter.line(`${reg(op.target)}.remove();`)
    return true
  }

  return null
}

export const dom_elements_codegen: CodegenPlugin = {
  name: 'dom-elements-codegen',
  mount: [mount_dom_node],
  patch: [patch_dom_node],
  unmount: [unmount_dom_node],
}
