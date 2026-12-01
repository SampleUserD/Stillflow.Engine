import type {
  BlueprintNode,
  MountOp,
  PatchOp,
  ProgramModule,
  SubProgram,
} from '@/stillflow-compiler/program'

export interface EmittedDomCode {
  readonly module_code: string
  readonly body_code: string
  readonly used_helpers: ReadonlySet<string>
}

export function emit_dom_from_program(mod: ProgramModule, uid = 0): EmittedDomCode {
  const expr = (id: number) => mod.expressions[id]?.code ?? 'undefined'
  const module_lines: string[] = []
  const body_lines: string[] = []
  const used_helpers = new Set<string>()

  const helper = (name: string): string => {
    used_helpers.add(name)

    return name
  }

  // 1. Статические слепки Blueprint -> в шапку файла (один раз на модуль!)
  for (const bp of mod.blueprints) {
    const html = blueprint_to_html(bp.root)
    module_lines.push(
      `const __tpl_${uid}_${bp.id} = /*#__PURE__*/ (() => {`,
      `  const t = document.createElement('template');`,
      `  t.innerHTML = ${JSON.stringify(html)};`,
      `  return t.content.firstChild;`,
      `})();`
    )
  }

  // 2. Группируем вложенные подпрограммы по parent_id
  const children_by_parent = new Map<number | null, SubProgram[]>()

  for (const sp of mod.subprograms) {
    const list = children_by_parent.get(sp.parent_id) ?? []

    list.push(sp)

    children_by_parent.set(sp.parent_id, list)
  }

  const emit_patch_fn = (sp: SubProgram, indent: string, out: string[]) => {
    const sig = sp.kind === 'for_item' ? '(__dirty = -1, __next)' : '(__dirty = -1)';
    out.push(`${indent}function patch${sig} {`);
    if (sp.kind === 'for_item') {
      out.push(`${indent}  if (__next !== undefined) $it = __next;`)
    }

    let i = 0
    while (i < sp.patch.length) {
      const op = sp.patch[i]
      if (op.op === 'GUARD_DIRTY') {
        out.push(`${indent}  if (__dirty & ${op.mask}) {`)

        for (let k = 1; k <= op.skip_count; k++) {
          out.push(`${indent}    ${emit_patch_op(sp.patch[i + k], expr, helper)}`)
        }

        out.push(`${indent}  }`)
        i += op.skip_count + 1
      } else {
        out.push(`${indent}  ${emit_patch_op(op, expr, helper)}`)

        i++
      }
    }
    out.push(`${indent}}`)
  }

  const emit_sp_body = (sp: SubProgram, indent: string, out: string[]) => {
    for (const loc of sp.locals) {
      out.push(`${indent}const ${loc.var_name} = (${expr(loc.init_expr_id)})();`)
    }

    for (const child_sp of children_by_parent.get(sp.id) ?? []) {
      const sig = child_sp.kind === 'for_item' ? '($it, $index)' : '(__ctx)'
      out.push(`${indent}function __sp_${child_sp.id}${sig} {`)
      emit_sp_body(child_sp, indent + '  ', out)
      const roots =
        child_sp.root_regs.length === 1
          ? `__s${child_sp.root_regs[0]}`
          : `[${child_sp.root_regs.map((r) => `__s${r}`).join(', ')}]`
      out.push(`${indent}  return { root: ${roots}, patch };`)
      out.push(`${indent}}`)
    }

    const tracked = new Set<number>()

    for (const op of sp.patch) {
      if (op.op === 'PATCH_ATTR' || op.op === 'PATCH_TEXT') {
        tracked.add(op.expr_id)
      }
    }
    for (const id of tracked) {
      out.push(`${indent}let __prev_${id} = ${expr(id)};`)
    }

    for (const op of sp.mount) {
      out.push(`${indent}${emit_mount_op(op, uid, expr, helper)}`)
    }

    emit_patch_fn(sp, indent, out)
  }

  // 3. Корневая подпрограмма разворачивается прямо в function($parent) и возвращает return patch;
  const entry_sp = mod.subprograms[mod.entry]

  if (entry_sp) {
    emit_sp_body(entry_sp, String(), body_lines)

    for (const reg of entry_sp.root_regs) {
      body_lines.push(`$parent.appendChild(__s${reg});`)
    }

    body_lines.push(`return patch;`)
  }

  return {
    module_code: module_lines.join('\n'),
    body_code: body_lines.join('\n'),
    used_helpers,
  }
}

function emit_mount_op(
  op: MountOp,
  uid: number,
  expr: (id: number) => string,
  helper: (name: string) => string
): string {
  switch (op.op) {
    case 'CREATE_EL':
      return `const __s${op.dst} = document.createElement(${JSON.stringify(op.tag)});`
    case 'INSTANTIATE_BLUEPRINT':
      return `const __s${op.dst} = __tpl_${uid}_${op.blueprint_id}.cloneNode(true);`
    case 'CHILD_AT':
      return `const __s${op.dst} = __s${op.src}.${index_path_to_dom(op.index_path)};`
    case 'CREATE_STATIC_TEXT':
      return `const __s${op.dst} = document.createTextNode(${JSON.stringify(op.text)});`
    case 'CREATE_DYN_TEXT':
      return `const __s${op.dst} = document.createTextNode(${expr(op.expr_id)});`
    case 'SET_TEXT':
      return `__s${op.target}.data = ${expr(op.expr_id)};`
    case 'CREATE_ANCHOR':
      return `const __s${op.dst} = document.createTextNode('');`
    case 'APPEND':
      return `__s${op.parent}.appendChild(__s${op.child});`
    case 'SET_STATIC_ATTR':
      return `__s${op.target}.setAttribute(${JSON.stringify(op.name)}, ${JSON.stringify(op.value)});`
    case 'SET_DYN_ATTR':
      return `__s${op.target}.setAttribute(${JSON.stringify(op.name)}, ${expr(op.expr_id)});`
    case 'BIND_EVENT':
      return op.delegated
        ? `${helper('__delegate')}(__s${op.target}, ${JSON.stringify(op.event_name)}, ${expr(op.handler_expr_id)});`
        : `__s${op.target}.addEventListener(${JSON.stringify(op.event_name)}, ${expr(op.handler_expr_id)});`
    case 'MOUNT_FOR':
      return `${helper(`__mount_for_${op.mode}`)}(__s${op.anchor}, ${expr(op.collection_expr_id)}, __sp_${op.item_program_id});`
    case 'MOUNT_IF':
      return `${helper(`__mount_if_${op.mode}`)}(__s${op.anchor}, [${op.branches.map((b) => `[${b.condition_expr_id !== null ? `() => ${expr(b.condition_expr_id)}` : 'null'}, __sp_${b.branch_program_id}]`).join(', ')}]);`
    case 'MOUNT_COMPONENT':
      return `const __s${op.anchor} = ${expr(op.component_expr_id)}({ ${op.props.map((p) => `${p.name}: ${expr(p.expr_id)}`).join(', ')} });`
  }
}

function emit_patch_op(
  op: PatchOp,
  expr: (id: number) => string,
  helper: (name: string) => string
): string {
  switch (op.op) {
    case 'PATCH_TEXT':
      return `{ const __v = ${expr(op.expr_id)}; if (__v !== __prev_${op.expr_id}) { __s${op.target}.data = __prev_${op.expr_id} = __v; } }`
    case 'PATCH_ATTR':
      return `{ const __v = ${expr(op.expr_id)}; if (__v !== __prev_${op.expr_id}) { __s${op.target}.setAttribute(${JSON.stringify(op.name)}, (__prev_${op.expr_id} = __v)); } }`
    case 'PATCH_FOR':
      return `${helper(`__patch_for_${op.mode}`)}(__s${op.anchor}, ${expr(op.collection_expr_id)}, __sp_${op.item_program_id});`
    case 'PATCH_IF':
      return `${helper(`__patch_if_${op.mode}`)}(__s${op.anchor}, [${op.branches.map((b) => `[${b.condition_expr_id !== null ? `() => ${expr(b.condition_expr_id)}` : 'null'}, __sp_${b.branch_program_id}]`).join(', ')}]);`
    case 'PATCH_COMPONENT':
      return `__s${op.anchor}(${op.dirty_mask});`
    default:
      return String()
  }
}

function blueprint_to_html(node: BlueprintNode): string {
  if (node.kind === 'text') return escape_html(node.value)
  if (node.kind === 'slot') return ' '

  const attrs = Object.entries(node.static_attrs)
    .map(([k, v]) => (v === 'true' ? ` ${k}` : ` ${k}="${escape_html(v)}"`))
    .join(String())

  return `<${node.tag}${attrs}>${node.children.map(blueprint_to_html).join(String())}</${node.tag}>`
}

function index_path_to_dom(path: readonly number[]): string {
  return path
    .map((idx) => (idx === 0 ? 'firstChild' : `firstChild${'.nextSibling'.repeat(idx)}`))
    .join('.')
}

function escape_html(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
