import type { CollectedNode, CollectSummary } from '@/stillflow-compiler/phases/collect'
import type { ProgramModule, RegId, SubProgram } from '@/stillflow-compiler/program'

import { ProgramBuilder, SubProgramBuilder } from './builder'
import { lower_blueprint_subtree } from './passes/blueprint'
import { emit_node_dynamics } from './passes/dynamics'

export function lower_to_program(root: CollectedNode, summary: CollectSummary): ProgramModule {
  const prog = new ProgramBuilder(summary)
  const root_sp = prog.create_subprogram('root', null)

  for (const v of root.annotated.desugar_meta.declarations) {
    root_sp.add_local(v.name, v.initializer)
  }

  const root_reg = lower_node(root, root_sp, prog, null)

  root_sp.add_root_reg(root_reg)
  prog.finalize_subprogram(root_sp)

  return prog.build(0)
}

function lower_children_into_subprogram(
  children: readonly CollectedNode[],
  declarations: CollectedNode['annotated']['desugar_meta']['declarations'],
  kind: SubProgram['kind'],
  parent_id: number,
  prog: ProgramBuilder
): number {
  const sp = prog.create_subprogram(kind, parent_id)

  for (const v of declarations) {
    sp.add_local(v.name, v.initializer)
  }

  for (const child of children) {
    const r = lower_node(child, sp, prog, null)

    sp.add_root_reg(r)
  }

  prog.finalize_subprogram(sp)

  return sp.id
}

function lower_node(
  wrapper: CollectedNode,
  sp: SubProgramBuilder,
  prog: ProgramBuilder,
  exclusive_parent_reg: RegId | null
): RegId {
  const { node, verdicts, desugar_meta } = wrapper.annotated

  // 1. Fast-path клонирования шаблона (INSTANTIATE_BLUEPRINT + CHILD_AT)
  if (verdicts.can_clone_template && node.kind === 'Element') {
    return lower_blueprint_subtree(wrapper, sp)
  }

  // 2. Цикл <for select={...}> с поддержкой exclusive vs anchored
  if (verdicts.kind === 'for' && desugar_meta.for_specs) {
    const mode = exclusive_parent_reg !== null ? 'exclusive' : 'anchored'
    const anchor = exclusive_parent_reg !== null ? exclusive_parent_reg : sp.alloc_reg()

    if (mode === 'anchored') {
      sp.emit_mount({ op: 'CREATE_ANCHOR', dst: anchor })
    }

    const collection_expr_id = prog.get_expr_id(desugar_meta.for_specs.select_code)
    const { mask } = prog.get_dirty(desugar_meta.for_specs.select_code)
    const item_program_id = lower_children_into_subprogram(
      wrapper.children,
      desugar_meta.declarations,
      'for_item',
      sp.id,
      prog
    )

    sp.emit_mount({ op: 'MOUNT_FOR', mode, anchor, collection_expr_id, item_program_id })
    sp.emit_patch(mask, { op: 'PATCH_FOR', mode, anchor, collection_expr_id, item_program_id })

    return anchor
  }

  // 3. Условный блок <if>/<elif>/<else>
  if (verdicts.kind === 'if' && wrapper.branches) {
    const mode = exclusive_parent_reg !== null ? 'exclusive' : 'anchored'
    const anchor = exclusive_parent_reg !== null ? exclusive_parent_reg : sp.alloc_reg()

    if (mode === 'anchored') {
      sp.emit_mount({ op: 'CREATE_ANCHOR', dst: anchor })
    }

    let combined_mask = 0

    const branches = wrapper.branches.map((br) => {
      let condition_expr_id = null

      if (br.condition !== null) {
        condition_expr_id = prog.get_expr_id(br.condition)
        combined_mask |= prog.get_dirty(br.condition).mask
      }

      const branch_program_id = lower_children_into_subprogram(
        br.children,
        [],
        'if_branch',
        sp.id,
        prog
      )

      return { condition_expr_id, branch_program_id }
    })

    sp.emit_mount({ op: 'MOUNT_IF', mode, anchor, branches })

    if (combined_mask !== 0) {
      sp.emit_patch(combined_mask, { op: 'PATCH_IF', mode, anchor, branches })
    }

    return anchor
  }

  // 4. Компонент
  if (verdicts.kind === 'Component' && node.kind === 'Component') {
    const anchor = sp.alloc_reg()
    const component_expr_id = prog.get_expr_id(node.name)
    let dirty_mask = 0

    const props = desugar_meta.clean_attributes
      .filter((attribute): attribute is Extract<typeof attribute, { type: 'static' | 'expression' }> => attribute.type === 'static' || attribute.type === 'expression')
      .map(attribute => {
        if (attribute.type === 'static') {
          return {
            name: attribute.name,
            expr_id: prog.get_expr_id(JSON.stringify(attribute.value)),
            dirty_bit: -1
          }
        }

        const name = attribute.name
        const expr_id = prog.get_expr_id(attribute.code)
        const { bit, mask } = prog.get_dirty(attribute.code)

        dirty_mask |= mask

        return { name, expr_id, dirty_bit: bit }
      })

    sp.emit_mount({ op: 'MOUNT_COMPONENT', anchor, component_expr_id, props })

    if (dirty_mask !== 0) {
      sp.emit_patch(dirty_mask, { op: 'PATCH_COMPONENT', anchor, dirty_mask })
    }

    return anchor
  }

  // 5. Структурный ElementNode (содержащий <for> или <if>)
  if (node.kind === 'Element') {
    const reg = sp.alloc_reg()

    sp.emit_mount({ op: 'CREATE_EL', dst: reg, tag: node.tag })

    for (const attribute of desugar_meta.clean_attributes) {
      if (attribute.type === 'static' || attribute.type === 'boolean') {
        sp.emit_mount({ op: 'SET_STATIC_ATTR', target: reg, name: attribute.name, value: attribute.value })
      }
    }

    emit_node_dynamics(wrapper, reg, sp)

    // Если единственный ребёнок элемента — <for> или <if>, включаем exclusive fast-path!
    const is_exclusive_container =
      wrapper.children.length === 1 &&
      (wrapper.children[0].annotated.verdicts.kind === 'for' || wrapper.children[0].annotated.verdicts.kind === 'if')

    if (is_exclusive_container) {
      lower_node(wrapper.children[0], sp, prog, reg)
    } else {
      for (const child of wrapper.children) {
        const child_reg = lower_node(child, sp, prog, null)

        sp.emit_mount({ op: 'APPEND', parent: reg, child: child_reg })
      }
    }

    return reg
  }

  // 6. Одиночный текст или выражение
  const reg = sp.alloc_reg()

  if (node.kind === 'StaticText') {
    sp.emit_mount({ op: 'CREATE_STATIC_TEXT', dst: reg, text: node.value })
  } else if (node.kind === 'DynamicText' || node.kind === 'Expression') {
    emit_node_dynamics(wrapper, reg, sp)
  }

  return reg
}
