import { guard, pipe, Step } from '@/stillflow-new-compiler/00-00-shared'
import { MountOp, ProgramModule, RegId, SubProgram } from '@/stillflow-new-compiler/00-00-shared/types'
import { CodeEmitter } from '@/stillflow-new-compiler/00-00-shared/dsl'
import { CodegenPlugin, CodegenStepCtx, reg, sp_fn, tpl_var } from '@/stillflow-new-compiler/00-00-shared/target'
import { emit_prop_assign } from './dom-elements'

export interface SoAColumnMeta {
  readonly kind: 'text' | 'attr'
  readonly attr_name?: string
  readonly expr_id: number
  readonly dirty_mask: number
  readonly is_root: boolean
  readonly item_mask?: number
  readonly external_mask?: number
}

export interface SoAListEventMeta {
  readonly event_name: string
  readonly prop_name: string
  readonly handler_expr_id: number
  readonly payload_expr_id?: number
  readonly target_reg: RegId
}

const mount_clone: Step<MountOp, boolean, CodegenStepCtx> = pipe(
  guard((op): op is Extract<MountOp, { op: 'CLONE_TEMPLATE' }> => op.op === 'CLONE_TEMPLATE'),
  (op, ctx) => {
    ctx.emitter.line(`const ${reg(op.destination)} = ${tpl_var(ctx.uid, op.template_id)}.cloneNode(true);`)
    return true
  }
)

const mount_child_at: Step<MountOp, boolean, CodegenStepCtx> = pipe(
  guard((op): op is Extract<MountOp, { op: 'CHILD_AT' }> => op.op === 'CHILD_AT'),
  (op, ctx) => {
    const chain = op.steps
      .map((s) => {
        if (s.direction === 'first') return `.firstChild${'.nextSibling'.repeat(s.count)}`
        if (s.direction === 'last') return `.lastChild${'.previousSibling'.repeat(s.count)}`
        if (s.direction === 'next') return '.nextSibling'.repeat(s.count)
        return '.previousSibling'.repeat(s.count)
      })
      .join(String())

    ctx.emitter.line(`const ${reg(op.dst)} = ${reg(op.src)}${chain};`)
    return true
  }
)

function emit_soa_driver(sp: SubProgram, ctx: Omit<CodegenStepCtx, 'sp'>): boolean {
  if (!sp.soa_meta) {
    return false
  }

  const { root_reg, col_regs, columns, list_events, has_external_deps } = sp.soa_meta as {
    root_reg: number
    col_regs: number[]
    columns: SoAColumnMeta[]
    list_events: SoAListEventMeta[]
    has_external_deps?: boolean
  }

  const non_root_cols = col_regs.map((r, i) => ({ r, i })).filter(({ r }) => r !== root_reg)
  const all_arrays = ['__roots', ...non_root_cols.map(({ i }) => `_c${i}`)]

  const emit_column_update = (emitter: CodeEmitter, column: SoAColumnMeta, index: number) => {
    const target = column.is_root ? '__roots[$i]' : `_c${index}[$i]`

    if (column.kind === 'text') {
      emitter.line(`${target}.data = ${ctx.expr(column.expr_id)};`)
    } else {
      emit_prop_assign(emitter, target, column.attr_name!, ctx.expr(column.expr_id))
    }
  }

  const emit_init_item = (method: CodeEmitter) => {
    ctx.emit_mount_list(sp.mount, { ...ctx, sp, emitter: method })

    for (const event of list_events) {
      if (event.payload_expr_id !== undefined) {
        method.line(`${reg(event.target_reg)}.${event.prop_name}_argument = ${ctx.expr(event.payload_expr_id)};`)
      }

      method.line(`${reg(event.target_reg)}.${event.prop_name} = ${ctx.expr(event.handler_expr_id)};`)
    }
  }

  ctx.emitter.block(`const ${sp_fn(ctx.uid, sp.id)} = (() =>`, (emitter) => {
    emitter.declaration('const', [
      ['__roots', '[]'],
      ...non_root_cols.map(({ i }) => [`_c${i}`, '[]'] as [string, string]),
    ])

    emitter.object((object) => {
      object
        .property('__soa', true)
        .shorthand('__roots')
        .property('__masks', JSON.stringify(sp.soa_meta!.masks))
        .method('create', ['$it', '$index'], (method) => {
          ctx.emit_mount_list(sp.mount, { ...ctx, sp, emitter: method })

          for (const event of list_events) {
            if (event.payload_expr_id !== undefined) {
              method.line(`${reg(event.target_reg)}.${event.prop_name}_argument = ${ctx.expr(event.payload_expr_id)};`)
            }

            method.line(`${reg(event.target_reg)}.${event.prop_name} = ${ctx.expr(event.handler_expr_id)};`)
          }

          method.line(`__roots.push(${reg(root_reg)});`)

          for (const { r, i } of non_root_cols) {
            method.line(`_c${i}.push(${reg(r)});`)
          }

          method.line(`return ${reg(root_reg)};`)
        })
        .method('patch', ['$i', '_dirty', '$it'], (method) => {
          columns.forEach((col, idx) => {
            const mask = col.item_mask ?? 0

            if (mask === 0) {
              return
            }

            method.guarded_if('_dirty', mask, (branch) => emit_column_update(branch, col, idx))
          })
        })
        .method('insert', ['$i', '$it', '$index = $i'], (method) => {
          emit_init_item(method)

          method.line(`__roots.splice($i, 0, ${reg(root_reg)});`)

          for (const { r, i } of non_root_cols) {
            method.line(`_c${i}.splice($i, 0, ${reg(r)});`)
          }

          method.line(`return ${reg(root_reg)};`)
        })
        .method('swap', ['i', 'j'], (m) => {
          m.declaration('let', [['t']])
          for (const arr of all_arrays) {
            m.line(`t = ${arr}[i]; ${arr}[i] = ${arr}[j]; ${arr}[j] = t;`)
          }
        })
        .method('remove', ['i'], (m) => {
          for (const arr of all_arrays) {
            m.line(`${arr}.splice(i, 1);`)
          }
        })
        .method('clear', [], (m) => {
          for (const arr of all_arrays) {
            m.line(`${arr}.length = 0;`)
          }
        })

      if (has_external_deps) {
        object.method('patch_all', ['_dirty', 'source'], (m) => {
          m.declaration('const', [['len', '__roots.length']])
          m.if('len === 0', (b) => b.line('return;'))
          columns.forEach((col, idx) => {
            const mask = col.external_mask ?? 0

            if (mask === 0) {
              return
            }

            m.guarded_if('_dirty', mask, (b) => {
              b.for_range('$i', '0', 'len', (loop) => {
                loop.declaration('const', [['$it', 'source.at($i)']])
                emit_column_update(loop, col, idx)
              })
            })
          })
        })
      }
    }, 'return ')
  }, ')();')

  return true
}

export const dom_templates_codegen: CodegenPlugin = {
  name: 'dom-templates-codegen',
  emit_header(mod: ProgramModule, uid: number, emitter: CodeEmitter) {
    mod.templates.forEach((html, tpl_id) => {
      emitter.line(
        `const ${tpl_var(uid, tpl_id)} = /*#__PURE__*/ (() => { const t = document.createElement("template"); t.innerHTML = ${JSON.stringify(html)}; return t.content.firstChild; })();`
      )
    })
  },
  mount: [mount_clone, mount_child_at],
  subprogram: emit_soa_driver,
}
