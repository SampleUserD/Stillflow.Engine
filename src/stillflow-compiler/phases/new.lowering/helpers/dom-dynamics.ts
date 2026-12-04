import type { CollectedNode } from "@/stillflow-compiler/phases/new.collect/types"
import type { SubProgramBuilder } from "@/stillflow-compiler/phases/new.lowering/builder"
import type { RegisterId } from "@/stillflow-compiler/phases/new.lowering/fsm"

function emit_element_dynamics(node: CollectedNode, element_register: RegisterId, builder: SubProgramBuilder): void {
  const { clean_attributes, events, declarations } = node.annotated.desugar_meta
  const { expressions_ids, dirty_masks } = node.context

  for (const declarartion of declarations) {
    const expression_id = expressions_ids.get(`let:${declarartion.name}`)!
    const mask = dirty_masks.get(`let:${declarartion.name}`) || 0

    builder.add_local(declarartion.name, expression_id, mask)
  }

  for (const attribute of clean_attributes) {
    if (attribute.type === 'expression') {
      const slot = `attr:${attribute.name}`;
      const expr_id = expressions_ids.get(slot)!;
      const mask = dirty_masks.get(slot) ?? node.dirty.mask;

      builder.emit_mount({ op: 'SET_DYN_ATTR', target: element_register, name: attribute.name, expr_id });
      builder.emit_guarded_patch(mask, [{ op: 'PATCH_ATTR', target: element_register, name: attribute.name, expr_id }])
    }

    if (attribute.type === 'spread') {
      const slot = `spread:0`
      const expr_id = expressions_ids.get(slot)!
      const mask = dirty_masks.get(slot) || node.dirty.mask

      builder.emit_mount({ op: 'SET_SPREAD', target: element_register, expr_id })
      builder.emit_guarded_patch(mask, [{ op: 'PATCH_SPREAD', target: element_register, expr_id }])
    }
  }

  for (const event of events) {
    const handler_expr_id = expressions_ids.get(`event:${event.name}`)!;

    builder.emit_mount({
      op: 'BIND_EVENT',
      target: element_register,
      event_name: event.name,
      handler_expr_id,
      delegated: Boolean(event.delegated),
    });
  }
}

export function needs_dynamic_text_guards(node: CollectedNode, length: number = 1): boolean {
  return node.annotated.verdicts.kind === 'DynamicText' && length > 1
}

export function has_subtree_dynamics(node: CollectedNode): boolean {
  if (node.dirty.mask !== 0 || node.context.expressions_ids.size > 0 || node.verdicts.has_recursive_component) {
    return true
  }

  const ast = node.annotated

  if (ast.desugar_meta.events.length > 0) {
    return true
  }

  for (const child of node.children) {
    if (has_subtree_dynamics(child)) {
      return true
    }
  }

  return false
}

export function emit_element_dynamics_for_blueprint(node: CollectedNode, element_register: RegisterId, builder: SubProgramBuilder): void {
  emit_element_dynamics(node, element_register, builder)
}

export function emit_element_dynamics_for_live_dom(node: CollectedNode, element_register: RegisterId, builder: SubProgramBuilder): void {
  const { clean_attributes } = node.annotated.desugar_meta

  for (const attribute of clean_attributes) {
    if (attribute.type === 'static') {
      builder.emit_mount({ op: 'SET_STATIC_ATTR', target: element_register, name: attribute.name, value: attribute.value })
    }

    if (attribute.type === 'boolean') {
      builder.emit_mount({ op: 'SET_STATIC_ATTR', target: element_register, name: attribute.name, value: String() })
    }
  }

  emit_element_dynamics(node, element_register, builder)
}

export function build_blueprint_html(node: CollectedNode, parent: CollectedNode | null = null): string {
  const kind = node.annotated.node.kind

  if (kind === 'StaticText') {
    return escape_html(node.annotated.node.value)
  }

  if (kind === 'DynamicText' || kind === 'Expression') {
    if (needs_dynamic_text_guards(node, parent?.children.length)) {
      return `<!--<separator:${kind}>--> <!--</separator:${kind}>-->`
    }

    return ' '
  }

  const ast = node.annotated.node

  if (ast.kind === 'Element') {
    const tag = ast.tag
    const attributes = ast.attributes
      .filter(attribute => attribute.type === 'boolean' || attribute.type === 'static')
      .map((attribute: any) => ` ${attribute.name}="${escape_html(attribute.value)}"`)
      .join(String())
    const content = node.children
      .map(child => build_blueprint_html(child, node))
      .join(String())

    return `<${tag}${attributes}>${content}</${tag}>`
  }

  return String()
}

function escape_html(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}