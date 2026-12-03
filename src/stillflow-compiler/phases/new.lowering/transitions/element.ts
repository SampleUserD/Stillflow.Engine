import type { CollectedNode } from "@/stillflow-compiler/phases/new.collect/types"
import type { LoweringFSMContext, RegisterId, TransitionHandler } from "@/stillflow-compiler/phases/new.lowering/fsm"
import {
  build_blueprint_html,
  emit_element_dynamics_for_live_dom,
  emit_element_dynamics_for_blueprint,
} from "@/stillflow-compiler/phases/new.lowering/helpers/dom-dynamics"

function is_exclusive_holder(node: CollectedNode): boolean {
  if (node.children.length !== 1) {
    return false
  }

  const kind = node.children[0].annotated.verdicts.kind

  return kind === 'for' || kind === 'if'
}

function calculate_dom_index(children: readonly CollectedNode[], to: number): number {
  const is_dynamic_text_node = (node: CollectedNode) => node.annotated.node.kind === 'DynamicText'

  let offset: number = 0

  for (let index = 0; index < to; index++) {
    if (is_dynamic_text_node(children[index])) {
      offset += 2
    }
  }

  if (is_dynamic_text_node(children[to])) {
    offset += 1
  }

  return to + offset
}

function mount_element_children_livedom(node: CollectedNode, element_register: RegisterId, context: LoweringFSMContext): void {
  const exclusive = is_exclusive_holder(node)

  for (let index = 0; index < node.children.length; index++) {
    context.step(node.children[index], {
      state: 'live_dom',
      parent_register: element_register,
      index_path: context.index_path,
      child_index: index,
      flags: {
        is_exclusive_container: exclusive
      }
    })
  }
}

function mount_element_children_blueprint(node: CollectedNode, element_register: RegisterId, context: LoweringFSMContext): void {
  for (let index = 0; index < node.children.length; index++) {
    const dom_index = calculate_dom_index(node.children, index)

    context.step(node.children[index], {
      state: 'blueprint',
      parent_register: element_register,
      index_path: context.index_path,
      child_index: dom_index,
      flags: {
        is_exclusive_container: false
      }
    })
  }
}

export const on_top_root_element: TransitionHandler = (node, context) => {
  const { can_clone_template } = node.annotated.verdicts
  const element_register = context.builder.subprogram.alloc_reg()
  const ast = node.annotated.node

  if (ast.kind !== 'Element') {
    return null
  }

  if (can_clone_template) {
    const template = context.builder.program.register_template(build_blueprint_html(node))

    context.builder.subprogram.emit_mount({ op: 'CLONE_TEMPLATE', destination: element_register, template_id: template })

    emit_element_dynamics_for_blueprint(node, element_register, context.builder.subprogram)
    mount_element_children_blueprint(node, element_register, context)
  } else {
    context.builder.subprogram.emit_mount({ op: 'CREATE_EL', dst: element_register, tag: ast.tag })

    emit_element_dynamics_for_live_dom(node, element_register, context.builder.subprogram)
    mount_element_children_livedom(node, element_register, context)
  }

  return element_register
}

export const on_blueprint_element: TransitionHandler = (node, context) => {
  if (node.verdicts.has_subtree_dynamics === false) {
    return null
  }

  const element_register = context.builder.subprogram.alloc_reg()

  context.builder.subprogram.emit_mount({
    op: 'CHILD_AT',
    dst: element_register,
    src: context.parent_register,
    index_path: [...context.index_path, context.child_index]
  })

  emit_element_dynamics_for_blueprint(node, element_register, context.builder.subprogram)
  mount_element_children_blueprint(node, element_register, context)

  return element_register
}

export const on_live_element: TransitionHandler = (node, context) => {
  const { can_clone_template } = node.annotated.verdicts
  const element_register = context.builder.subprogram.alloc_reg()
  const ast = node.annotated.node

  if (ast.kind !== 'Element') {
    return null
  }

  if (can_clone_template) {
    const template_id = context.builder.program.register_template(build_blueprint_html(node))

    context.builder.subprogram.emit_mount({ op: 'CLONE_TEMPLATE', destination: element_register, template_id })
    context.builder.subprogram.emit_mount({ op: 'APPEND', parent: context.parent_register, child: element_register })

    emit_element_dynamics_for_blueprint(node, element_register, context.builder.subprogram)
    mount_element_children_blueprint(node, element_register, context);
  } else {
    context.builder.subprogram.emit_mount({ op: 'CREATE_EL', dst: element_register, tag: ast.tag })
    context.builder.subprogram.emit_mount({ op: 'APPEND', parent: context.parent_register, child: element_register })

    emit_element_dynamics_for_live_dom(node, element_register, context.builder.subprogram)
    mount_element_children_livedom(node, element_register, context)
  }

  return element_register
}