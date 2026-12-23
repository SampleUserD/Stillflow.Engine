import { IdGenerator, type ModuleId, type NodeId, type SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { SymbolTable } from '@/stillflow-final-compiler/00-core/symbol-table'
import type { ParseResult } from '@/stillflow-final-compiler/02-parse/parse-module'
import type { SemanticsTable } from '@/stillflow-final-compiler/03-semantics/analyze-semantics'
import { ReactivePathTrie, PathTrieNode } from '@/stillflow-final-compiler/03-semantics/path-trie'

export interface RetainedFunction {
  readonly symbol_id: SymbolId
  readonly params: readonly SymbolId[]
  readonly body: readonly SurfaceHIR[]
}

export interface InlinedLocalScope {
  readonly id: NodeId
  readonly self: SymbolId
  readonly body: readonly SurfaceHIR[]
}

export interface InlinedProject {
  readonly symbols: SymbolTable
  readonly entry_scope: Extract<SurfaceHIR, { kind: 'reactive-scope' }>
  // Все неинлайненные функции верхнего уровня (is_recursive, is_hoistable и внешне недоступные)
  readonly retained_functions: ReadonlyMap<SymbolId, RetainedFunction>
  // Актуальные префиксные деревья и маски патчей (с учётом клонированных экземпляров)
  readonly path_tries: ReadonlyMap<SymbolId, ReactivePathTrie>
  readonly patch_masks: ReadonlyMap<NodeId, number>

  readonly local_scopes: readonly InlinedLocalScope[]
}

interface InlineEnv {
  // Аргументы вызова (paramId -> ExpressionIR)
  readonly bindings: ReadonlyMap<SymbolId, ExpressionIR>
  // Переименование локальных символов при повторном инлайнинге (oldId -> newId)
  readonly remap: ReadonlyMap<SymbolId, SymbolId>
}

const EMPTY_ENV: InlineEnv = {
  bindings: new Map(),
  remap: new Map(),
}

export function inline_project(parsed: ParseResult, semantics: SemanticsTable): InlinedProject | Error {
  const { symbols, modules, entry, node_ids } = parsed
  const entry_mod = modules.get(entry)

  if (!entry_mod || !entry_mod.global_scope_node) {
    return new Error('Entry module does not contain a global "$()" reactive scope')
  }

  // Копируем таблицы масок из SemanticsTable, чтобы при повторном инлайнинге дополнять их для клонов
  const path_tries = new Map<SymbolId, ReactivePathTrie>(semantics.path_tries)
  const patch_masks = new Map<NodeId, number>(semantics.patch_masks)

  // Отслеживаем функции, которые уже были развёрнуты 1 раз (Zero-Copy при первом вызове!)
  const already_inlined = new Set<SymbolId>()
  const uninlined_callees = new Set<SymbolId>()

  // Собираем все функции, которые должны остаться на уровне модуля (рекурсивные + hoistable + недоступные)
  const retained_functions = new Map<SymbolId, RetainedFunction>()

  const can_inline_function = (callee_id: SymbolId, caller_module: ModuleId): boolean => {
    const info = symbols.get(callee_id)

    if (!info.functional) {
      return false
    }

    if (!info.functional.is_component) {
      return false
    }

    if (info.functional.is_component && !semantics.is_recursive.has(callee_id)) {
      return true
    }

    if (semantics.is_recursive.has(callee_id)) {
      return false
    }

    // Пункт 3.1.1 / 3.1.2: проверяем межфайловую видимость свободных переменных
    if (info.module !== caller_module) {
      const free = semantics.free_vars.get(callee_id)
      const caller_mod = modules.get(caller_module)!
      const caller_visible = new Set<SymbolId>(caller_mod.top_level_symbols.values())

      if (free) {
        for (const dep_id of free) {
          const dep_info = symbols.get(dep_id)

          if (dep_info.kind === 'external' || dep_info.kind === 'root_ctx') {
            continue
          }

          // Если зависимость из того же чужого модуля и не импортирована в вызывающий файл — не инлайним
          if (dep_info.module === info.module && !caller_visible.has(dep_id)) {
            return false
          }
        }
      }
    }

    return true
  }

  const clone_trie_for_context = (old_ctx: SymbolId, new_ctx: SymbolId): void => {
    const src = path_tries.get(old_ctx)

    if (!src) {
      return
    }

    const copy = new ReactivePathTrie()
    // Копируем все корни дерева
    for (const [root_sym] of (src as unknown as { _roots: Map<SymbolId, PathTrieNode> })._roots) {
      copy.clone_symbol_tree(root_sym, root_sym)
    }

    path_tries.set(new_ctx, copy)
  }

  const remap_symbol = (id: SymbolId, env: InlineEnv): SymbolId => {
    return env.remap.get(id) ?? id
  }

  // Подготовка окружения при разворачивании вызова функции callee_id(args)
  const prepare_call_inline = (
    callee_id: SymbolId,
    args: readonly ExpressionIR[],
    caller_env: InlineEnv,
    caller_module: ModuleId
  ): { readonly body: readonly SurfaceHIR[]; readonly env: InlineEnv } | Error => {
    const info = symbols.get(callee_id)
    const fn = info.functional!

    if (args.length > fn.params.length) {
      return new Error(`Too many arguments passed to "${info.name}": expected ${fn.params.length}, got ${args.length}`)
    }

    const bindings = new Map<SymbolId, ExpressionIR>(caller_env.bindings)
    const remap = new Map<SymbolId, SymbolId>(caller_env.remap)

    // 1. Связываем позиционные параметры с уже переписанными аргументами вызова
    for (let i = 0; i < fn.params.length; i++) {
      const param_id = fn.params[i]
      const arg_expr =
        i < args.length
          ? rewrite_expr(args[i], caller_env, caller_module)
          : { kind: 'literal' as const, value: undefined }

      if (arg_expr instanceof Error) {
        return arg_expr
      }

      bindings.set(param_id, arg_expr)
    }

    // 2. Zero-Copy при первом вызове; клонирование локалов при повторных вызовах
    const is_first_time = !already_inlined.has(callee_id)

    if (is_first_time) {
      already_inlined.add(callee_id)
    } else {
      for (const local_id of fn.locals) {
        const cloned_id = symbols.clone(local_id)
        remap.set(local_id, cloned_id)

        // Переносим битовые маски пути на новый SymbolId во всех контекстах
        for (const trie of path_tries.values()) {
          trie.clone_symbol_tree(local_id, cloned_id)
        }
      }
    }

    return {
      body: fn.body,
      env: { bindings, remap },
    }
  }

  // Переписывание ExpressionIR
  const rewrite_expr = (
    expr: ExpressionIR,
    env: InlineEnv,
    current_module: ModuleId
  ): ExpressionIR | Error => {
    switch (expr.kind) {
      case 'literal':
        return expr

      case 'symbol-ref': {
        // 1. Параметр заинлайненного вызова
        const bound = env.bindings.get(expr.id)

        if (bound) {
          return bound
        }

        // 2. Переименованный локал при повторном инлайне
        const mapped_id = remap_symbol(expr.id, env)
        const info = symbols.get(mapped_id)

        // 3. Раскрытие <let> (macro_let)
        if (info.kind === 'macro_let' && info.initializer) {
          return rewrite_expr(info.initializer, env, current_module)
        }

        return mapped_id === expr.id ? expr : { kind: 'symbol-ref', id: mapped_id }
      }

      case 'member': {
        const object = rewrite_expr(expr.object, env, current_module)

        if (object instanceof Error) {
          return object
        }

        if (expr.computed && typeof expr.property !== 'string') {
          const property = rewrite_expr(expr.property, env, current_module)

          if (property instanceof Error) {
            return property
          }

          return { ...expr, object, property }
        }

        return { ...expr, object }
      }

      case 'call': {
        // Инлайнинг обычной JS-функции-выражения (например, const x = double(a))
        if (expr.callee.kind === 'symbol-ref') {
          const target_id = remap_symbol(expr.callee.id, env)

          if (can_inline_function(target_id, current_module)) {
            const prepared = prepare_call_inline(target_id, expr.args, env, current_module)

            if (prepared instanceof Error) {
              return prepared
            }

            const target_mod = symbols.get(target_id).module

            const inlined_body = rewrite_hir_list(prepared.body, prepared.env, target_mod, false)

            if (inlined_body instanceof Error) {
              return inlined_body
            }

            if (inlined_body.length === 1 && inlined_body[0].kind === 'text') {
              return inlined_body[0].expression
            }

            return { kind: 'jsx-expr', body: inlined_body }
          }
        }

        const callee = rewrite_expr(expr.callee, env, current_module)

        if (callee instanceof Error) {
          return callee
        }

        const args: ExpressionIR[] = []

        for (const arg of expr.args) {
          const next_arg = rewrite_expr(arg, env, current_module)

          if (next_arg instanceof Error) {
            return next_arg
          }

          args.push(next_arg)
        }

        return { kind: 'call', callee, args }
      }

      case 'binary':
      case 'assign': {
        const left = rewrite_expr(expr.left, env, current_module)

        if (left instanceof Error) {
          return left
        }

        const right = rewrite_expr(expr.right, env, current_module)

        if (right instanceof Error) {
          return right
        }

        return { ...expr, left, right }
      }

      case 'unary':
      case 'update': {
        const argument = rewrite_expr(expr.argument, env, current_module)

        if (argument instanceof Error) {
          return argument
        }

        return { ...expr, argument }
      }

      case 'conditional': {
        const test = rewrite_expr(expr.test, env, current_module)

        if (test instanceof Error) {
          return test
        }

        const consequent = rewrite_expr(expr.consequent, env, current_module)

        if (consequent instanceof Error) {
          return consequent
        }

        const alternate = rewrite_expr(expr.alternate, env, current_module)

        if (alternate instanceof Error) {
          return alternate
        }

        return { kind: 'conditional', test, consequent, alternate }
      }

      case 'array': {
        const elements: ExpressionIR[] = []

        for (const el of expr.elements) {
          const next = rewrite_expr(el, env, current_module)

          if (next instanceof Error) {
            return next
          }

          elements.push(next)
        }

        return { kind: 'array', elements }
      }

      case 'object': {
        const props: Array<{ readonly key: string; readonly value: ExpressionIR }> = []

        for (const prop of expr.props) {
          const value = rewrite_expr(prop.value, env, current_module)

          if (value instanceof Error) {
            return value
          }

          props.push({ key: prop.key, value })
        }

        return { kind: 'object', props }
      }

      case 'arrow-fn': {
        const captures = expr.captures.map(capture => remap_symbol(capture, env))

        if (Array.isArray(expr.body)) {
          const body = rewrite_hir_list(expr.body, env, current_module, false)

          if (body instanceof Error) {
            return body
          }

          return { ...expr, body, captures }
        }

        const body = rewrite_expr(expr.body as ExpressionIR, env, current_module)

        if (body instanceof Error) {
          return body
        }

        return { ...expr, body, captures }
      }

      case 'jsx-expr': {
        const body = rewrite_hir_list(expr.body, env, current_module, false)

        if (body instanceof Error) {
          return body
        }

        return { kind: 'jsx-expr', body }
      }

      case 'reactive-expr': {
        const next_self = symbols.clone(expr.self)

        clone_trie_for_context(expr.self, next_self)

        const next_remap = new Map(env.remap)

        next_remap.set(expr.self, next_self)

        const body = rewrite_hir_list(expr.body, { bindings: env.bindings, remap: next_remap }, current_module, true)

        if (body instanceof Error) {
          return body
        }

        const captures = expr.captures.map(capture => remap_symbol(capture, env))

        return { kind: 'reactive-expr', self: next_self, body, captures }
      }

      case 'raw-js': {
        const deps = expr.deps.map((d) => remap_symbol(d, env))

        return { ...expr, deps }
      }
    }
  }

  // Переписывание списка SurfaceHIR (is_cloned = true при повторном разворачивании выдает свежие NodeId)
  const rewrite_hir_list = (
    nodes: readonly SurfaceHIR[],
    env: InlineEnv,
    current_module: ModuleId,
    is_cloned: boolean
  ): SurfaceHIR[] | Error => {
    const out: SurfaceHIR[] = []

    const alloc_id = (old_id: NodeId): NodeId => {
      if (!is_cloned) {
        return old_id
      }

      const fresh = node_ids.allocate<NodeId>()
      const prev_mask = patch_masks.get(old_id)

      if (prev_mask !== undefined) {
        patch_masks.set(fresh, prev_mask)
      }

      return fresh
    }

    for (const node of nodes) {
      switch (node.kind) {
        case 'element': {
          const attributes: Array<{ name: string; value: ExpressionIR }> = []

          for (const attr of node.attributes) {
            const value = rewrite_expr(attr.value, env, current_module)

            if (value instanceof Error) {
              return value
            }

            attributes.push({ name: attr.name, value })
          }

          const children = rewrite_hir_list(node.children, env, current_module, is_cloned)

          if (children instanceof Error) {
            return children
          }

          out.push({
            id: alloc_id(node.id),
            kind: 'element',
            tag: node.tag,
            attributes,
            children,
          })

          break
        }

        case 'text': {
          const expression = rewrite_expr(node.expression, env, current_module)

          if (expression instanceof Error) {
            return expression
          }

          // Если в разметке встретился {children} или <let> с jsx-expr — разворачиваем JSX прямо в список!
          if (expression.kind === 'jsx-expr') {
            out.push(...expression.body)
          } else {
            out.push({ id: alloc_id(node.id), kind: 'text', expression })
          }

          break
        }

        case 'if': {
          const branches: Array<{ readonly test: ExpressionIR | null; readonly body: SurfaceHIR[] }> = []

          for (const branch of node.branches) {
            const test = branch.test !== null ? rewrite_expr(branch.test, env, current_module) : null

            if (test instanceof Error) {
              return test
            }

            const body = rewrite_hir_list(branch.body, env, current_module, is_cloned)

            if (body instanceof Error) {
              return body
            }

            branches.push({ test, body })
          }

          out.push({ id: alloc_id(node.id), kind: 'if', branches })

          break
        }

        case 'for': {
          const collection = rewrite_expr(node.collection, env, current_module)

          if (collection instanceof Error) {
            return collection
          }

          let item = node.item
          let index = node.index
          let next_env = env

          if (is_cloned) {
            item = symbols.clone(node.item)
            index = symbols.clone(node.index)

            const next_remap = new Map(env.remap)

            next_remap.set(node.item, item)
            next_remap.set(node.index, index)
            next_env = { bindings: env.bindings, remap: next_remap }
          }

          const body = rewrite_hir_list(node.body, next_env, current_module, is_cloned)

          if (body instanceof Error) {
            return body
          }

          out.push({
            id: alloc_id(node.id),
            kind: 'for',
            collection,
            item,
            index,
            body,
          })

          break
        }

        case 'mount': {
          const it = rewrite_expr(node.it, env, current_module)

          if (it instanceof Error) {
            return it
          }

          if (it.kind === 'jsx-expr') {
            out.push(...it.body)
          } else {
            out.push({ id: alloc_id(node.id), kind: 'mount', it })
          }

          break
        }

        case 'target': {
          const body = rewrite_hir_list(node.body, env, current_module, is_cloned)

          if (body instanceof Error) {
            return body
          }

          out.push({ id: alloc_id(node.id), kind: 'target', target_id: node.target_id, body })

          break
        }

        case 'reactive-scope': {
          const body = rewrite_hir_list(node.body, env, current_module, is_cloned)

          if (body instanceof Error) {
            return body
          }

          out.push({
            id: alloc_id(node.id),
            kind: 'reactive-scope',
            self: remap_symbol(node.self, env),
            is_global: node.is_global,
            body,
          })

          break
        }

        case 'call-node': {
          const callee_id = remap_symbol(node.callee, env)

          if (can_inline_function(callee_id, current_module)) {
            const was_inlined = already_inlined.has(callee_id)
            const prepared = prepare_call_inline(callee_id, node.args, env, current_module)

            if (prepared instanceof Error) {
              return prepared
            }

            const target_mod = symbols.get(callee_id).module
            const inlined_nodes = rewrite_hir_list(
              prepared.body,
              prepared.env,
              target_mod,
              is_cloned || was_inlined
            )

            if (inlined_nodes instanceof Error) {
              return inlined_nodes
            }

            out.push(...inlined_nodes)
          } else {
            // Оставляем вызов (для рекурсивных, hoistable и внешне недоступных функций)
            const args: ExpressionIR[] = []

            for (const arg of node.args) {
              const next_arg = rewrite_expr(arg, env, current_module)

              if (next_arg instanceof Error) {
                return next_arg
              }

              args.push(next_arg)
            }

            uninlined_callees.add(callee_id)

            out.push({
              id: alloc_id(node.id),
              kind: 'call-node',
              callee: callee_id,
              args,
            })
          }

          break
        }

        case 'patch': {
          const expression = rewrite_expr(node.expression, env, current_module)

          if (expression instanceof Error) {
            return expression
          }

          out.push({
            id: alloc_id(node.id),
            kind: 'patch',
            target_ctx: remap_symbol(node.target_ctx, env),
            expression,
            mutated_vars: node.mutated_vars.map((v) => remap_symbol(v, env)),
          })

          break
        }
      }
    }

    return out
  }

  // 1. Разворачиваем точку входа приложения ($root)
  const inlined_entry_list = rewrite_hir_list([entry_mod.global_scope_node], EMPTY_ENV, entry, false)

  if (inlined_entry_list instanceof Error) {
    return inlined_entry_list
  }

  const entry_scope = inlined_entry_list[0] as Extract<SurfaceHIR, { kind: 'reactive-scope' }>

  // 2. Разворачиваем тела всех неинлайненных функций (рекурсивных и транзитивно вызванных)
  const pending_fns: SymbolId[] = []

  for (const mod of modules.values()) {
    for (const sym_id of mod.top_level_symbols.values()) {
      const info = symbols.get(sym_id)
      if (info.functional && (semantics.is_recursive.has(sym_id) || uninlined_callees.has(sym_id))) {
        pending_fns.push(sym_id)
      }
    }
  }

  while (pending_fns.length > 0) {
    const sym_id = pending_fns.pop()!
    if (retained_functions.has(sym_id)) continue

    const info = symbols.get(sym_id)
    if (!info.functional) continue

    const before_size = uninlined_callees.size
    const body = rewrite_hir_list(info.functional.body, EMPTY_ENV, info.module, false)
    if (body instanceof Error) return body

    retained_functions.set(sym_id, {
      symbol_id: sym_id,
      params: info.functional.params,
      body,
    })

    if (uninlined_callees.size > before_size) {
      for (const next_id of uninlined_callees) {
        if (!retained_functions.has(next_id)) {
          pending_fns.push(next_id)
        }
      }
    }
  }

  const local_scopes: InlinedLocalScope[] = []

  for (const ls of parsed.local_scopes) {
    const mod_id = symbols.get(ls.self).module
    const body = rewrite_hir_list(ls.body, EMPTY_ENV, mod_id, false)

    if (body instanceof Error) {
      return body
    }

    local_scopes.push({ id: ls.id, self: ls.self, body })
  }

  return {
    symbols,
    entry_scope,
    retained_functions,
    local_scopes,
    path_tries,
    patch_masks,
  }
}
