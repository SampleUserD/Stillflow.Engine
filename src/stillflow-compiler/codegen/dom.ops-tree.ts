import type { MountOp, PatchOp } from '@/stillflow-compiler/program'
import type { OpEmitContext } from './behavior-tree/context'
import { leaf, selector, type BtNode } from './behavior-tree/core'

const DIRECT_DOM_PROPS: Readonly<Record<string, string>> = {
  class: 'className',
  value: 'value',
  checked: 'checked',
  disabled: 'disabled',
}

function emit_child_path(src_reg: number, index_path: readonly number[]): string {
  let chain = `__s${src_reg}`

  for (const idx of index_path) {
    chain += '.firstChild'

    if (idx > 0) {
      chain += '.nextSibling'.repeat(idx)
    }
  }

  return chain
}

// --- Behavior Tree для MountOp ---
export const mount_op_tree: BtNode<OpEmitContext & { op: MountOp }> = selector(
  // 1. Event Lifting внутри SoA-списка (ноль WeakMap.set и замыканий на строках)
  leaf(
    (c) => c.is_soa && c.op.op === 'BIND_EVENT' && c.op.delegated,
    (c) => {
      const op = c.op as Extract<MountOp, { op: 'BIND_EVENT' }>;
      const list = c.lifted_acc!;
      const prop = `__sf_ev_${c.sp.id}_${list.length}`;

      if (!list.some((e) => e.prop === prop)) {
        list.push({ event_name: op.event_name, prop })
      }

      c.out.push(`${c.indent}__s${op.target}.${prop} = ${c.expr(op.handler_expr_id)};`)
    }
  ),

  // 2. Прямые DOM-свойства (className, value, checked, disabled)
  leaf(
    (c) => c.op.op === 'SET_DYN_ATTR' && c.op.name in DIRECT_DOM_PROPS,
    (c) => {
      const op = c.op as Extract<MountOp, { op: 'SET_DYN_ATTR' }>;
      c.out.push(`${c.indent}__s${op.target}.${DIRECT_DOM_PROPS[op.name]} = ${c.expr(op.expr_id)};`)
    }
  ),

  // 3. Базовые DOM-инструкции
  leaf(
    () => true,
    (c) => {
      const op = c.op

      switch (op.op) {
        case 'MOUNT_COMPONENT':
          c.out.push(`const __comp_${op.dst} = __sp_${op.program_id}(${c.expr(op.props_expr_id)});`)
          break
        case 'INSERT_ROOT':
          c.out.push(`${c.helper('__insert_roots')}(__s${op.parent}, __comp_${op.instruction_register}.root, null);`)
          break
        case 'CLONE_TEMPLATE':
          c.out.push(`${c.indent}const __s${op.destination} = __tpl_${c.uid}_${op.template_id}.cloneNode(true);`)
          break
        case 'CREATE_EL':
          c.out.push(`${c.indent}const __s${op.dst} = document.createElement(${JSON.stringify(op.tag)});`)
          break
        case 'CREATE_STATIC_TEXT':
          c.out.push(`${c.indent}const __s${op.dst} = document.createTextNode(${JSON.stringify(op.text)});`)
          break
        case 'CREATE_DYN_TEXT':
          c.out.push(`${c.indent}const __s${op.dst} = document.createTextNode(${c.expr(op.expr_id)});`)
          break
        case 'CREATE_ANCHOR':
          c.out.push(`${c.indent}const __s${op.dst} = document.createComment("");`)
          break
        case 'CHILD_AT':
          c.out.push(`${c.indent}const __s${op.dst} = ${emit_child_path(op.src, op.index_path)};`)
          break
        case 'APPEND':
          c.out.push(`${c.indent}__s${op.parent}.appendChild(__s${op.child})`)
          break
        case 'SET_STATIC_ATTR':
          c.out.push(`${c.indent}__s${op.target}.setAttribute(${JSON.stringify(op.name)}, ${JSON.stringify(op.value)});`)
          break
        case 'SET_DYN_ATTR':
          c.out.push(`${c.indent}__s${op.target}.setAttribute(${JSON.stringify(op.name)}, ${c.expr(op.expr_id)})`)
          break
        case 'PATCH_TEXT':
          c.out.push(`${c.indent}__s${op.target}.data = ${c.expr(op.expr_id)};`)
          break
        case 'BIND_EVENT': {
          const fn = op.delegated ? c.helper('__delegate') : c.helper('__bind_event')

          c.out.push(`${c.indent}${fn}(__s${op.target}, ${JSON.stringify(op.event_name)}, ${c.expr(op.handler_expr_id)});`)

          break
        }
        case 'MOUNT_FOR': {
          const fn = c.helper(`__mount_for_${op.mode}`)

          c.out.push(`${c.indent}${fn}(__s${op.anchor}, ${c.expr(op.collection_expr_id)}, __sp_${op.item_program_id})`)

          const lifted = c.lifted_by_sp.get(op.item_program_id) ?? [];

          if (lifted.length > 0) {
            const parent_expr = op.mode === 'exclusive' ? `__s${op.anchor}` : `__s${op.anchor}.parentNode`;

            for (const ev of lifted) {
              c.out.push(`${c.indent}${c.helper('__delegate_list')}(${parent_expr}, ${JSON.stringify(ev.event_name)}, ${JSON.stringify(ev.prop)})`)
            }
          }

          break
        }
        case 'MOUNT_IF': {
          const branches_js = op.branches
            .map((b) => `{ cond: ${b.condition_expr_id === null ? 'null' : `() => ${c.expr(b.condition_expr_id)}`}, render: __sp_${b.branch_program_id} }`)
            .join(', ')

          c.out.push(`${c.indent}${c.helper('__mount_if')}(__s${op.anchor}, [${branches_js}])`)

          break
        }
      }
    }
  )
)

// --- Behavior Tree для PatchOp ---
export const patch_op_tree: BtNode<OpEmitContext & { op: PatchOp }> = selector(
  // 1. SoA + прямые DOM-свойства (без __prev_ кэша, т.к. FlushableCollection уже отфильтровал по ключу)
  leaf(
    (c) => c.is_soa && c.op.op === 'PATCH_ATTR' && c.op.name in DIRECT_DOM_PROPS,
    (c) => {
      const op = c.op as Extract<PatchOp, { op: 'PATCH_ATTR' }>;
      c.out.push(`${c.indent}__r${op.target}[$index].${DIRECT_DOM_PROPS[op.name]} = ${c.expr(op.expr_id)};`)
    }
  ),

  // 2. SoA + текст
  leaf(
    (c) => c.is_soa && c.op.op === 'PATCH_TEXT',
    (c) => {
      const op = c.op as Extract<PatchOp, { op: 'PATCH_TEXT' }>;
      c.out.push(`${c.indent}__r${op.target}[$index].data = ${c.expr(op.expr_id)};`)
    }
  ),

  // 3. AoS + прямые DOM-свойства с кэшированием __prev_
  leaf(
    (c) => !c.is_soa && c.op.op === 'PATCH_ATTR' && c.op.name in DIRECT_DOM_PROPS,
    (c) => {
      const op = c.op as Extract<PatchOp, { op: 'PATCH_ATTR' }>;
      const dom_prop = DIRECT_DOM_PROPS[op.name];
      c.out.push(`${c.indent}{ const __v = ${c.expr(op.expr_id)}; if (__v !== __prev_${op.expr_id}) { __s${op.target}.${dom_prop} = (__prev_${op.expr_id} = __v) } }`)
    }
  ),

  // 4. Общий fallback
  leaf(
    () => true,
    (c) => {
      const op = c.op;
      switch (op.op) {
        case 'PATCH_COMPONENT':
          c.out.push(`__comp_${op.instruction_register}.patch(__dirty, ${c.expr(op.props_expr_id)});`)
          break
        case 'PATCH_TEXT':
          c.out.push(`${c.indent}{ const __v = ${c.expr(op.expr_id)}; if (__v !== __prev_${op.expr_id}) { __s${op.target}.data = (__prev_${op.expr_id} = __v) } }`)
          break
        case 'PATCH_ATTR':
          if (c.is_soa) {
            c.out.push(`${c.indent}__r${op.target}[$index].setAttribute(${JSON.stringify(op.name)}, ${c.expr(op.expr_id)})`)
          } else {
            c.out.push(`${c.indent}{ const __v = ${c.expr(op.expr_id)}; if (__v !== __prev_${op.expr_id}) { __s${op.target}.setAttribute(${JSON.stringify(op.name)}, (__prev_${op.expr_id} = __v)) } }`)
          }
          break
        case 'PATCH_FOR':
          c.out.push(`${c.indent}${c.helper(`__patch_for_${op.mode}`)}(__s${op.anchor}, ${c.expr(op.collection_expr_id)}, __sp_${op.item_program_id})`)
          break
        case 'PATCH_IF':
          const branches_js = op.branches
            .map((b) => `{ cond: ${b.condition_expr_id === null ? 'null' : `() => ${c.expr(b.condition_expr_id)}`}, render: __sp_${b.branch_program_id} }`)
            .join(', ');

          c.out.push(`${c.indent}${c.helper('__patch_if')}(__s${op.anchor}, [${branches_js}])`)
          break
      }
    }
  )
)
