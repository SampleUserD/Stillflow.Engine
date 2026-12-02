import type { CollectedNode } from "@/stillflow-compiler/phases/new.collect/types"
import type { SubProgram } from "@/stillflow-compiler/program"
import {
  run_lowering_fsm,
  type LoweringDispatchTable,
  type LoweringFSMContext,
  type TransitionHandler,
} from "../fms"

/** Инвариант normalize: управляющие конструкции запрещены внутри blueprint */
export const unreachable_in_blueprint: TransitionHandler = node => {
  throw new Error(`[Lowering FSM] Узел '${node.annotated.verdicts.kind}' не может находиться внутри blueprint`)
}

export function create_control_flow_handlers(get_table: () => LoweringDispatchTable) {
  function compile_child_subprogram(children: readonly CollectedNode[], kind: SubProgram["kind"], context: LoweringFSMContext, for_node_id?: number): number {
    const child_sp = context.builder.program.create_subprogram(kind, context.builder.subprogram.id)

    if (kind === "for_item" && for_node_id !== undefined) {
      const masks = context.builder.program.summary.for_items_masks.get(for_node_id)

      if (masks !== undefined) {
        child_sp.set_field_masks(masks)
      }
    }

    run_lowering_fsm(get_table(), children, {
      program: context.builder.program,
      subprogram: child_sp
    })

    return child_sp.id
  }

  function resolve_anchor(context: LoweringFSMContext, allow_exclusive: boolean): { anchor_reg: number; mode: "exclusive" | "anchored" } {
    if (allow_exclusive && context.state === "live_dom" && context.flags.is_exclusive_container) {
      return { anchor_reg: context.parent_register, mode: "exclusive" }
    }

    const anchor_reg = context.builder.subprogram.alloc_reg()

    context.builder.subprogram.emit_mount({ op: "CREATE_ANCHOR", dst: anchor_reg })

    if (context.state === "live_dom") {
      context.builder.subprogram.emit_mount({ op: "APPEND", child: anchor_reg, parent: context.parent_register })
    }

    return { anchor_reg, mode: "anchored" };
  }

  const on_for: TransitionHandler = (node, context) => {
    const collection_expr_id = node.context.expressions_ids.get("select");

    if (collection_expr_id === undefined) {
      return null;
    }

    const { anchor_reg, mode } = resolve_anchor(context, true);
    const for_id = context.builder.program.next_for_id();
    const item_program_id = compile_child_subprogram(node.children, "for_item", context, for_id)

    context.builder.subprogram.emit_mount({ op: "MOUNT_FOR", anchor: anchor_reg, mode, collection_expr_id, item_program_id })
    context.builder.subprogram.emit_guarded_patch(node.dirty.mask, [{ op: "PATCH_FOR", anchor: anchor_reg, mode, collection_expr_id, item_program_id }])

    return mode === "anchored" ? anchor_reg : null;
  };

  const on_if: TransitionHandler = (node, context) => {
    if (node.type !== "if") return null;

    const { anchor_reg } = resolve_anchor(context, true);

    const branches = node.branches.map(branch => {
      return {
        condition_expr_id: branch.has_condition ? branch.condition : null,
        branch_program_id: compile_child_subprogram(branch.children, "if_branch", context)
      }
    });

    context.builder.subprogram.emit_mount({ op: "MOUNT_IF", anchor: anchor_reg, branches, mode: 'anchored' })

    context.builder.subprogram.emit_guarded_patch(node.dirty.mask, [{ op: "PATCH_IF", anchor: anchor_reg, branches, mode: 'anchored' }])

    return anchor_reg
  }

  const on_fragment: TransitionHandler = (node, context) => {
    for (let i = 0; i < node.children.length; i++) {
      const register = context.step(node.children[i], {
        state: context.state,
        parent_register: context.parent_register,
        index_path: context.index_path,
        child_index: context.child_index + i,
        flags: {
          is_exclusive_container: false
        }
      })

      if (context.state === "top_root" && register !== null) {
        context.builder.subprogram.add_root_reg(register);
      }
    }

    return null
  }

  return { on_for, on_if, on_fragment }
}
