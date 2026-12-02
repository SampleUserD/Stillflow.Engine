import type { ProgramModule, SubProgram } from '@/stillflow-compiler/program';
import type { CodegenContext, LiftedEvent } from './behavior-tree/context';
import { subprogram_behavior_tree } from './dom.subprogram-tree'

export interface CodegenOutput {
  readonly templates_init: string;
  readonly body: string;
  readonly used_helpers: ReadonlySet<string>;
}

let next_module_uid = 1;

export function generate_dom_code(mod: ProgramModule): CodegenOutput {
  const uid = next_module_uid++;
  const used_helpers = new Set<string>();
  const lifted_by_sp = new Map<number, LiftedEvent[]>();

  // Группируем подпрограммы по parent_id
  const children_by_parent = new Map<number | null, SubProgram[]>()
  const sp_by_id = new Map<number, SubProgram>()

  for (const sp of mod.subprograms) {
    sp_by_id.set(sp.id, sp);
    const list = children_by_parent.get(sp.parent_id) ?? [];
    list.push(sp);
    children_by_parent.set(sp.parent_id, list);
  }

  // Таблица выражений
  const expr_by_id = new Map<number, string>()

  for (const e of mod.expressions) {
    expr_by_id.set(e.id, e.code)
  }

  const expr = (id: number): string => expr_by_id.get(id) ?? 'undefined'
  const helper = (name: string): string => {
    used_helpers.add(name)
    return name
  }

  const base_ctx: CodegenContext = {
    mod,
    uid,
    children_by_parent,
    lifted_by_sp,
    used_helpers,
    expr,
    helper,
    emit_subprogram(sp, indent, out) {
      subprogram_behavior_tree({
        ...base_ctx,
        sp,
        indent,
        out,
        is_entry: false,
      })
    }
  }

  // Инициализация статических <template> на уровне модуля
  const tpl_lines: string[] = [];
  mod.templates.forEach((html, tpl_id) => {
    tpl_lines.push(
      `const __tpl_${uid}_${tpl_id} = /*#__PURE__*/ (() => { const t = document.createElement("template"); t.innerHTML = ${JSON.stringify(html)}; return t.content.firstChild; })();`
    )
  })

  // Тело компонента ($parent) => { ... }
  const entry_sp = sp_by_id.get(mod.entry)

  if (!entry_sp) {
    throw new Error(`[Codegen] Entry subprogram ${mod.entry} not found`);
  }

  const body_lines: string[] = [];

  subprogram_behavior_tree({
    ...base_ctx,
    sp: entry_sp,
    indent: '  ',
    out: body_lines,
    is_entry: true,
  });

  return {
    templates_init: tpl_lines.join('\n'),
    body: body_lines.join('\n'),
    used_helpers,
  };
}