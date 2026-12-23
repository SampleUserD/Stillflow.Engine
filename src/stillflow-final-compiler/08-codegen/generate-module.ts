import type { ExprId, MountOp, PatchOp, ProgramModule, SubProgram, SubProgramId, UnmountOp } from '@/stillflow-final-compiler/00-core/lir.types'
import type { CodegenCtx, FeaturePlugin, TargetDefinition } from '@/stillflow-final-compiler/07-lowering/plugin'
import type { ParseResult } from '@/stillflow-final-compiler/02-parse/parse-module'

const tpl_var = (uid: number, id: number): string => `__tpl_${uid}_${id}`
const sp_fn = (uid: number, id: number): string => `__sp_${uid}_${id}`

export interface GeneratedModuleOutput {
  readonly code: string
  readonly required_for_helpers: ReadonlySet<number> // 4-битные маски ForFlags (0..15)
  readonly required_if_helpers: ReadonlySet<number>  // 2-битные маски IfFlags (0..3)
  readonly required_runtime_helpers: ReadonlySet<string>
}

function emit_soa_driver_subprogram(
  sp: SubProgram,
  uid: number,
  expr_by_id: ReadonlyMap<ExprId, string>,
  plugins: readonly FeaturePlugin[],
  ctx: CodegenCtx,
  line: (text: string) => void,
  block: (header: string, body: () => void, suffix?: string) => void
): void {
  const [it_param = '$it', idx_param = '$index'] = sp.own_params
  const sig = sp.captured_params.join(', ')

  // Динамически извлекаем все свойства элемента цикла ($it.<field>) и их битовые маски из sp.patch
  const mask_by_field = new Map<string, number>()
  const escaped_it = it_param.replace(/\$/g, '\\$')
  const prop_re = new RegExp(`\\b${escaped_it}\\.([a-zA-Z_$][\\w$]*)`, 'g')

  let active_mask = 0x7fffffff

  const patched_regs = new Set<number>()

  for (const op of sp.patch) {
    if (op.op === 'GUARD_DIRTY') {
      active_mask = op.mask
      continue
    }

    if ('expr_id' in op) {
      const code = expr_by_id.get(op.expr_id) ?? ''

      for (const m of code.matchAll(prop_re)) {
        const field = m[1]
        mask_by_field.set(field, (mask_by_field.get(field) ?? 0) | active_mask)
      }
    }

    if ('target' in op && op.target > 0) {
      patched_regs.add(op.target)
    }
  }

  const field_masks = Array.from(mask_by_field.entries()).map(([k, m]) => `${JSON.stringify(k)}: ${m}`)

  block(`function ${sp_fn(uid, sp.id)}(${sig})`, () => {
    // Регистр 0 — корневой элемент строки (__roots), остальные регистры _r1.._rN — колонки (_c1.._cN)
    const cols: string[] = ['const __roots = []']

    for (let r = 1; r < sp.register_count; r++) {
      if (patched_regs.has(r)) {
        cols.push(`_c${r} = []`)
      }
    }

    line(`${cols.join(', ')};`)
    line(`const __masks = { ${field_masks.join(', ')} };`)

    // Вспомогательная функция: перенаправляет записи _r1.._rN в колонки _c1[idx].._cN[idx]
    const emit_row_body = (idx_expr: string, is_mount: boolean) => {
      const row_ctx: CodegenCtx = {
        ...ctx,
        line: (raw: string) => {
          // Пропускаем вставку в $parent — в SoA __for_3 сам вставляет возвращённый корневой элемент!
          if (raw.startsWith('$parent.appendChild(') || raw.startsWith('$parent.insertBefore(')) return
          // Заменяем локальные регистры _r1.._rN на колонки _c1[idx].._cN[idx]
          const rewritten = raw.replace(/\b_r([1-9]\d*)\b/g, (match, n) => patched_regs.has(Number(n)) ? `_c${n}[${idx_expr}]` : match)
          line(rewritten)
        },
      }

      if (is_mount) {
        if (sp.register_count > 0) line(`let _r0;`)
        for (const op of sp.mount) {
          for (const p of plugins) {
            if (p.codegen?.mount?.(op, row_ctx)) break
          }
        }
        line(`__roots[${idx_expr}] = _r0;`)
        line(`return _r0;`)
      } else {
        line(`const _r0 = __roots[${idx_expr}];`)
        const emit_patches = (ops: readonly PatchOp[]) => {
          let i = 0
          while (i < ops.length) {
            const cur = ops[i]
            if (cur.op === 'GUARD_DIRTY') {
              const slice = ops.slice(i + 1, i + 1 + cur.skip_count)
              block(`if (_dirty & ${cur.mask})`, () => emit_patches(slice))
              i += 1 + cur.skip_count
            } else {
              for (const p of plugins) {
                if (p.codegen?.patch?.(cur, row_ctx)) break
              }
              i++
            }
          }
        }
        emit_patches(sp.patch)
      }
    }

    // 1. create(it, i)
    block(`function create(${it_param}, ${idx_param})`, () => {
      const local_regs = []

      for (let r = 1; r < sp.register_count; r++) {
        if (!patched_regs.has(r)) local_regs.push(`_r${r}`)
      }

      line(`let ${local_regs.join(', ')};`)

      emit_row_body(idx_param, true)
    })

    // 2. patch(idx, _dirty, it)
    block(`function patch(${idx_param}, _dirty, ${it_param})`, () => {
      emit_row_body(idx_param, false)
    })

    // 3. remove(idx)
    block(`function remove(idx)`, () => {
      line(`__roots.splice(idx, 1);`)
      for (let r = 1; r < sp.register_count; r++) {
        if (patched_regs.has(r)) {
          line(`_c${r}.splice(idx, 1);`)
        }
      }
    })

    // 4. swap(i, j)
    block(`function swap(i, j)`, () => {
      line(`let tmp = __roots[i]; __roots[i] = __roots[j]; __roots[j] = tmp;`)
      for (let r = 1; r < sp.register_count; r++) {
        if (patched_regs.has(r)) {
          line(`tmp = _c${r}[i]; _c${r}[i] = _c${r}[j]; _c${r}[j] = tmp;`)
        }
      }
    })

    // 5. insert(idx, it, key)
    block(`function insert(idx, ${it_param}, ${idx_param})`, () => {
      const local_regs = []

      for (let r = 1; r < sp.register_count; r++) {
        if (!patched_regs.has(r)) local_regs.push(`_r${r}`)
      }

      line(`let ${local_regs.join(', ')};`)

      line(`__roots.splice(idx, 0, null);`)
      for (let r = 1; r < sp.register_count; r++) {
        if (patched_regs.has(r)) {
          line(`_c${r}.splice(idx, 0, null);`)
        }
      }
      emit_row_body('idx', true)
    })

    // 6. clear()
    block(`function clear()`, () => {
      line(`__roots.length = 0;`)
      for (let r = 1; r < sp.register_count; r++) {
        if (patched_regs.has(r)) {
          line(`_c${r}.length = 0;`)
        }
      }
    })

    line(`return { __roots, __masks, create, patch, remove, swap, insert, clear, unmount: clear };`)
  })
}

export function generate_module_code(
  mod: ProgramModule,
  uid: number,
  default_target: TargetDefinition,
  targets: ReadonlyMap<string, TargetDefinition>,
  parsed: ParseResult
): GeneratedModuleOutput {
  const lines: string[] = []
  let indent = 0

  const line = (text: string): void => {
    lines.push(`${'  '.repeat(indent)}${text}`)
  }

  const block = (header: string, body: () => void, suffix = ''): void => {
    line(`${header} {`)
    indent++
    body()
    indent--
    line(`}${suffix}`)
  }

  const sp_by_id = new Map<SubProgramId, SubProgram>(mod.subprograms.map((s) => [s.id, s]))
  const expr_by_id = new Map<ExprId, string>(mod.expressions.map((e) => [e.id, e.code]))

  const required_for_helpers = new Set<number>()
  const required_if_helpers = new Set<number>()
  const required_runtime_helpers = new Set<string>()
  const required_sf_events = new Set<string>()

  const sort_plugins = (def: TargetDefinition): readonly FeaturePlugin[] =>
    [...def.features].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))

  // 1. Инициализация запечённых HTML <template> на уровне модуля
  mod.templates.forEach((html, idx) => {
    line(`const ${tpl_var(uid, idx)} = document.createElement('template');`)
    line(`${tpl_var(uid, idx)}.innerHTML = ${JSON.stringify(html)};`)
  })
  if (mod.templates.length > 0) line('')

  // 2. Плоский вывод ВСЕХ SubProgram на верхнем уровне модуля (Lambda Lifting — никаких вложенных замыканий!)
  for (const sp of mod.subprograms) {
    const active_target = sp.target_id ? (targets.get(sp.target_id) ?? default_target) : default_target
    const plugins = sort_plugins(active_target)

    const ctx: CodegenCtx = {
      mod,
      uid,
      sp,
      sp_by_id,
      expr: (id) => expr_by_id.get(id) ?? 'undefined',
      line,
      block,
      require_for_helper: (flags) => {
        required_for_helpers.add(flags)
        return `__for_${flags}`
      },
      require_if_helper: (flags) => {
        required_if_helpers.add(flags)
        return `__if_${flags}`
      },
      require_runtime_helper: (name) => {
        required_runtime_helpers.add(name)
        return name
      },
      require_sf_event: (event_name) => {
        required_sf_events.add(event_name)
        return `__sf_${event_name}`
      },
    }

    const emit_mount = (op: MountOp): void => {
      for (const p of plugins) {
        if (p.codegen?.mount?.(op, ctx)) return
      }
      throw new Error(`[Codegen] No plugin handled mount op "${op.op}"`)
    }

    const emit_patch_list = (ops: readonly PatchOp[]): void => {
      let i = 0
      while (i < ops.length) {
        const cur = ops[i]
        if (cur.op === 'GUARD_DIRTY') {
          const slice = ops.slice(i + 1, i + 1 + cur.skip_count)
          block(`if (_dirty & ${cur.mask})`, () => {
            emit_patch_list(slice)
          })
          i += 1 + cur.skip_count
        } else {
          let handled = false
          for (const p of plugins) {
            if (p.codegen?.patch?.(cur, ctx)) {
              handled = true
              break
            }
          }
          if (!handled) throw new Error(`[Codegen] No plugin handled patch op "${cur.op}"`)
          i++
        }
      }
    }

    const emit_unmount = (op: UnmountOp): void => {
      for (const p of plugins) {
        if (p.codegen?.unmount?.(op, ctx)) return
      }

      throw new Error(`[Codegen] No plugin handled unmount op "${op.op}"`)
    }

    if (sp.kind === 'soa-driver') {
      emit_soa_driver_subprogram(sp, uid, expr_by_id, plugins, ctx, line, block)
      line(String())
      continue
    }

    // Формируем сигнатуру плоской функции: ($parent, [$before], ...own_params, ...captured_params)
    const sig_parts: string[] = ['$parent']
    if (sp.needs_before) sig_parts.push('$before')
    sig_parts.push(...sp.own_params, ...sp.captured_params)

    const is_entry = sp.id === mod.entry
    const fn_name = is_entry ? `export function mount_app` : `function ${sp_fn(uid, sp.id)}`

    block(`${fn_name}(${sig_parts.join(', ')})`, () => {
      // Объявляем локальные регистры состояния (_r0, _r1, ...)
      if (sp.register_count > 0) {
        const regs = Array.from({ length: sp.register_count }, (_, r) => `_r${r}`)
        line(`let ${regs.join(', ')};`)
      }

      for (const op of sp.mount) {
        emit_mount(op)
      }

      const update_params =
        sp.own_params.length > 0
          ? ['_dirty = 0x7fffffff', ...sp.own_params.map((p) => `__next_${p} = ${p}`)]
          : ['_dirty = 0x7fffffff']

      block(`const _update = (${update_params.join(', ')}) =>`, () => {
        for (const p of sp.own_params) {
          line(`${p} = __next_${p};`)
        }
        emit_patch_list(sp.patch)
      }, ';')

      if (sp.unmount.length > 0) {
        block(`_update.unmount = () =>`, () => {
          for (const op of sp.unmount) {
            emit_unmount(op)
          }
        }, ';')
      }

      line('return _update;')
    })
    line(String())
  }

  // 3. Собираем импорты специализированных хелперов из виртуального модуля 'stillflow:helpers' и базового рантайма
  const imports: string[] = []
  const specialized = [
    ...Array.from(required_for_helpers).map((f) => `__for_${f}`),
    ...Array.from(required_if_helpers).map((f) => `__if_${f}`),
  ]

  if (specialized.length > 0) {
    imports.push(`import { ${specialized.join(', ')} } from ${JSON.stringify(default_target.helpers_pkg ?? 'stillflow:helpers')};`)
  }

  if (required_runtime_helpers.size > 0) {
    imports.push(`import { ${Array.from(required_runtime_helpers).join(', ')} } from ${JSON.stringify(default_target.runtime_pkg ?? '@stillflow/engine')};`)
  }

  const sf_dispatchers = Array.from(required_sf_events).map((ev) => `function __sf_${ev}(e) { return this.$$${ev}(e, this.$$${ev}_d); }`)
  const header_parts = [...imports, ...sf_dispatchers]
  const header = header_parts.length > 0 ? `${header_parts.join('\n')}\n\n` : ''

  let final_top_level_js = parsed.raw_top_level_js

  for (const [scope_id, info] of mod.local_scope_sps) {
    const sub_sp = sp_by_id.get(info.sp_id)!
    const self_name = parsed.symbols.mangle(info.self)
    const caps =
      sub_sp.captured_symbols.length > 0
        ? `, ${sub_sp.captured_symbols
          .map((sym_id) => {
            const sym_info = parsed.symbols.get(sym_id)
            const name = parsed.symbols.mangle(sym_id)
            return sym_info.kind === 'module' && sym_info.owner.type === 'local' ? `() => ${name}` : name
          })
          .join(', ')}`
        : String()
    const factory_code = `(($p, $b) => { ${self_name} = __sp_${uid}_${info.sp_id}($p, $b, (d) => ${self_name}?.(d)${caps}); return ${self_name}; })`

    final_top_level_js = final_top_level_js.replace(`__SF_LOCAL_SCOPE__(${scope_id})`, factory_code)
  }

  return {
    code: `${header}${lines.join('\n')}\n\n${final_top_level_js}`,
    required_for_helpers,
    required_if_helpers,
    required_runtime_helpers,
  }
}
