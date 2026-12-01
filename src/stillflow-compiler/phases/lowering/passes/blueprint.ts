import type { CollectedNode } from '@/stillflow-compiler/phases/collect'
import type { BlueprintNode, RegId } from '@/stillflow-compiler/program'
import type { SubProgramBuilder } from '../builder'
import { emit_node_dynamics } from './dynamics'

export function lower_blueprint_subtree(root: CollectedNode, sp: SubProgramBuilder): RegId {
  const dynamic_targets: Array<{ node: CollectedNode, index_path: number[] }> = []

  const build_bp = (w: CollectedNode, index_path: number[]): BlueprintNode => {
    const { node, desugar_meta } = w.annotated

    if (node.kind === 'StaticText') {
      return { kind: 'text', value: node.value }
    }

    if (node.kind === 'DynamicText' || node.kind === 'Expression') {
      dynamic_targets.push({ node: w, index_path })

      return { kind: 'slot' }
    }

    const tag = node.kind === 'Element' ? node.tag : node.name
    const has_dynamic =
      desugar_meta.events.length > 0 ||
      desugar_meta.clean_attributes.some((a) => a.type === 'expression' || a.type === 'spread')

    if (has_dynamic) {
      dynamic_targets.push({ node: w, index_path })
    }

    const static_attrs: Record<string, string> = {}

    for (const attribute of desugar_meta.clean_attributes) {
      if (attribute.type === 'static' || attribute.type === 'boolean') {
        static_attrs[attribute.name] = attribute.value
      }
    }

    return {
      kind: 'el',
      tag,
      static_attrs,
      children: w.children.map((c, idx) => build_bp(c, [...index_path, idx])),
    }
  }

  const blueprint_id = sp.prog.add_blueprint(build_bp(root, []))
  const root_reg = sp.alloc_reg()

  sp.emit_mount({ op: 'INSTANTIATE_BLUEPRINT', dst: root_reg, blueprint_id })

  for (const { node, index_path } of dynamic_targets) {
    const target_reg = index_path.length === 0 ? root_reg : sp.alloc_reg()

    if (index_path.length > 0) {
      sp.emit_mount({ op: 'CHILD_AT', dst: target_reg, src: root_reg, index_path })
    }

    emit_node_dynamics(node, target_reg, sp, true)
  }

  return root_reg
}
