import { generate, types } from '@babel/core'
import { IdGenerator, type ModuleId, type SymbolId, type NodeId } from '@/stillflow-final-compiler/00-core/ids'

import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { ParseContext } from './context'
import type { ModuleGraph, ModuleNode } from '@/stillflow-final-compiler/01-module-graph/types'

import { unwrap } from './unwrap'
import { SymbolTable } from '@/stillflow-final-compiler/00-core/symbol-table'
import { LexicalScope } from './scope'
import { extract_mutated_symbols, lower_expression } from './lower-expression'
import { lower_jsx_root } from './lower-jsx'

export interface ParsedModule {
  readonly id: ModuleId
  readonly path: string
  // Локальные верхнеуровневые символы модуля: local_name -> SymbolId
  readonly top_level_symbols: ReadonlyMap<string, SymbolId>
  // Глобальный $(...) вызов модуля, если он есть в этом файле
  readonly global_scope_node: Extract<SurfaceHIR, { kind: 'reactive-scope' }> | null
}

export interface LocalReactiveScopeEntry {
  readonly id: NodeId
  readonly self: SymbolId
  readonly body: SurfaceHIR[]
}

export interface ParseResult {
  readonly raw_js_functions: string
  readonly raw_top_level_js: string

  readonly symbols: SymbolTable
  readonly modules: ReadonlyMap<ModuleId, ParsedModule>
  readonly node_ids: IdGenerator
  readonly entry: ModuleId

  readonly local_scopes: readonly LocalReactiveScopeEntry[]
}

interface HoistedFunctionEntry {
  readonly symbol_id: SymbolId
  readonly fn_node: types.FunctionDeclaration | types.FunctionExpression | types.ArrowFunctionExpression
}

interface ModuleDraft {
  readonly node: ModuleNode
  readonly scope: LexicalScope
  readonly top_level: Map<string, SymbolId>
  readonly functions: HoistedFunctionEntry[]
  readonly variables: Array<{ symbol_id: SymbolId; init: types.Expression | null }>
}

function emit_renamed_js(
  node: types.Node,
  scope: LexicalScope,
  symbols: SymbolTable,
  ctx: ParseContext,
  local_scopes: LocalReactiveScopeEntry[]
): string {
  const clean = types.cloneNode(unwrap(node), true)

  const rename_walk = (cur: types.Node, cur_scope: LexicalScope): void => {
    // 1. Локальный вызов $(<JSX />) внутри JS-функции (const Counter = $(...) или plugins.add($(<h1>...</h1>)))
    if (
      types.isCallExpression(cur) &&
      types.isIdentifier(cur.callee, { name: '$' }) &&
      cur.arguments.length === 1 &&
      (types.isJSXElement(cur.arguments[0]) || types.isJSXFragment(cur.arguments[0]))
    ) {
      const arg = cur.arguments[0]
      const jsx_body = ctx.lower_jsx_element(arg, cur_scope)
      if (jsx_body instanceof Error) {
        throw jsx_body
      }

      const self_sym = cur_scope.resolve('$self')
      const scope_id = ctx.alloc_node_id()
      local_scopes.push({ id: scope_id, self: self_sym, body: jsx_body })

      // Заменяем AST-узел $(...) на маркерный вызов __SF_LOCAL_SCOPE__(scope_id),
      // который lower_project превратит в фабрику ($p) => { let $self; $self = __sp_X($p, ...); return $self; }
      Object.assign(
        cur,
        types.callExpression(types.identifier('__SF_LOCAL_SCOPE__'), [types.numericLiteral(scope_id as number)])
      )
      return
    }

    // 2. Прямой вызов $self() -> $self_m0_18?.(0x7fffffff)
    if (
      types.isCallExpression(cur) &&
      types.isIdentifier(cur.callee, { name: '$self' }) &&
      cur.arguments.length === 0
    ) {
      const self_mangled = symbols.mangle(cur_scope.resolve('$self'))
      Object.assign(
        cur,
        types.optionalCallExpression(
          types.identifier(self_mangled),
          [types.numericLiteral(0x7fffffff)],
          true
        )
      )
      return
    }

    // 3. Замена $patch($root | $self, expr) -> (expr, $ctx?.(0x7fffffff))
    if (
      types.isCallExpression(cur) &&
      types.isIdentifier(cur.callee, { name: '$patch' }) &&
      cur.arguments.length === 2 &&
      types.isIdentifier(cur.arguments[0])
    ) {
      const ctx_mangled = symbols.mangle(cur_scope.resolve(cur.arguments[0].name))
      const mut_arg = cur.arguments[1]
      rename_walk(mut_arg, cur_scope)

      Object.assign(
        cur,
        types.sequenceExpression([
          mut_arg as types.Expression,
          types.optionalCallExpression(
            types.identifier(ctx_mangled),
            [types.numericLiteral(0x7fffffff)],
            true
          ),
        ])
      )
      return
    }

    if (types.isIdentifier(cur)) {
      const id = cur_scope.resolve(cur.name)
      const info = symbols.get(id)
      if (info.kind !== 'external') {
        cur.name = symbols.mangle(id)
      }
      return
    }

    if (types.isMemberExpression(cur) && !cur.computed) {
      rename_walk(cur.object, cur_scope)
      return
    }

    if (types.isObjectProperty(cur) && !cur.computed) {
      rename_walk(cur.value, cur_scope)
      return
    }

    if (types.isFunction(cur)) {
      const fn_scope = cur_scope.child()
      const code = generate(cur.body).code
      const has_local_dollar = code.includes('$(')

      let local_self_mangled: string | null = null
      if (has_local_dollar) {
        const local_self = fn_scope.declare('$self', 'local_ctx')
        fn_scope.bind('$self', local_self)
        local_self_mangled = symbols.mangle(local_self)
      }

      if (cur.id) {
        cur.id.name = symbols.mangle(cur_scope.resolve(cur.id.name))
      }

      for (const p of cur.params) {
        if (types.isIdentifier(p)) {
          p.name = symbols.mangle(fn_scope.declare(p.name, 'param'))
        } else if (types.isAssignmentPattern(p) && types.isIdentifier(p.left)) {
          p.left.name = symbols.mangle(fn_scope.declare(p.left.name, 'param'))
          rename_walk(p.right, fn_scope)
        }
      }

      rename_walk(cur.body, fn_scope)

      if (local_self_mangled && types.isBlockStatement(cur.body)) {
        cur.body.body.unshift(
          types.variableDeclaration('let', [
            types.variableDeclarator(types.identifier(local_self_mangled)),
          ])
        )
      }

      return
    }

    if (types.isBlockStatement(cur) || types.isForStatement(cur)) {
      const block_scope = cur_scope.child()
      const stmts = types.isBlockStatement(cur) ? cur.body : cur.init ? [cur.init] : []

      // Предварительно регистрируем локальные переменные И вложенные FunctionDeclaration (increment / decrement)
      for (const s of stmts) {
        if (types.isFunctionDeclaration(s) && s.id) {
          block_scope.declare(s.id.name, 'function', { owner: { type: 'local', scope_id: 0 as any } })
        } else if (types.isVariableDeclaration(s)) {
          for (const d of s.declarations) {
            if (types.isIdentifier(d.id)) {
              block_scope.declare(d.id.name, 'module', { owner: { type: 'local', scope_id: 0 as any } })
            } else if (types.isObjectPattern(d.id)) {
              for (const prop of d.id.properties) {
                if (types.isObjectProperty(prop) && types.isIdentifier(prop.value)) {
                  block_scope.declare(prop.value.name, 'module', { owner: { type: 'local', scope_id: 0 as any } })
                }
              }
            }
          }
        }
      }

      for (const key of Object.keys(cur) as (keyof types.Node)[]) {
        const val = cur[key]
        if (Array.isArray(val)) {
          for (const item of val) {
            if (types.isNode(item)) rename_walk(item as types.Node, block_scope)
          }
        } else if (types.isNode(val)) {
          rename_walk(val as types.Node, block_scope)
        }
      }
      return
    }

    for (const key of Object.keys(cur) as (keyof types.Node)[]) {
      const val = cur[key]
      if (Array.isArray(val)) {
        for (const item of val) {
          if (types.isNode(item)) {
            rename_walk(item as types.Node, cur_scope)
          }
        }
      } else if (types.isNode(val)) {
        rename_walk(val as types.Node, cur_scope)
      }
    }
  }

  rename_walk(clean, scope)
  return generate(clean).code
}

export function parse_module_graph(graph: ModuleGraph): ParseResult | Error {
  const symbols = new SymbolTable()
  const node_ids = new IdGenerator()

  const js_blocks: string[] = []
  const local_scopes: LocalReactiveScopeEntry[] = []

  // Единый глобальный символ $root на всё приложение
  const entry_mod = graph.modules.get(graph.entry)!
  const root_ctx_sym = symbols.declare({
    module: entry_mod.id,
    name: '$root',
    kind: 'root_ctx',
    owner: { type: 'none' },
  })

  // === ПРОХОД 1: Hoisting верхнеуровневых деклараций всех модулей ===
  // Это гарантирует, что при взаимных импортах (A <-> B) все SymbolId уже существуют.
  const drafts = new Map<ModuleId, ModuleDraft>()

  for (const mod_id of graph.order) {
    const mod = graph.modules.get(mod_id)!
    const mod_scope = new LexicalScope(symbols, mod_id, {
      owner: { type: 'global' },
      is_boundary: false,
    })

    mod_scope.bind('$root', root_ctx_sym)
    mod_scope.bind('$self', root_ctx_sym)

    const top_level = new Map<string, SymbolId>()
    const functions: HoistedFunctionEntry[] = []
    const variables: Array<{ symbol_id: SymbolId; init: types.Expression | null }> = []

    const register_var_decl = (decl: types.VariableDeclaration) => {
      for (const declarator of decl.declarations) {
        if (declarator.id.type === 'ObjectPattern' && declarator.init) {
          for (const prop of declarator.id.properties) {
            if (types.isObjectProperty(prop) && types.isIdentifier(prop.key) && types.isIdentifier(prop.value)) {
              const prop_name = prop.value.name
              const sym = mod_scope.declare(prop_name, 'module', { owner: { type: 'global' } })

              top_level.set(prop_name, sym)

              variables.push({
                symbol_id: sym,
                init: types.memberExpression(declarator.init, prop.key),
              })
            }
          }

          continue
        }

        if (declarator.id.type === 'Identifier') {
          const name = declarator.id.name
          const init = declarator.init ?? null

          if (init && (types.isFunctionExpression(init) || types.isArrowFunctionExpression(init))) {
            const sym = mod_scope.declare(name, 'function', { owner: { type: 'none' } })

            top_level.set(name, sym)

            functions.push({ symbol_id: sym, fn_node: init })
          } else {
            const sym = mod_scope.declare(name, 'module', { owner: { type: 'global' } })

            top_level.set(name, sym)

            variables.push({ symbol_id: sym, init })
          }
        }
      }
    }

    for (const stmt of mod.ast.program.body) {
      if (types.isFunctionDeclaration(stmt) && stmt.id) {
        const sym = mod_scope.declare(stmt.id.name, 'function', { owner: { type: 'none' } })

        top_level.set(stmt.id.name, sym)

        functions.push({ symbol_id: sym, fn_node: stmt })
      } else if (types.isVariableDeclaration(stmt)) {
        register_var_decl(stmt)
      } else if (types.isExportNamedDeclaration(stmt) && stmt.declaration) {
        if (types.isFunctionDeclaration(stmt.declaration) && stmt.declaration.id) {
          const name = stmt.declaration.id.name
          const sym = mod_scope.declare(name, 'function', { owner: { type: 'none' } })

          top_level.set(name, sym)

          functions.push({ symbol_id: sym, fn_node: stmt.declaration })
        } else if (types.isVariableDeclaration(stmt.declaration)) {
          register_var_decl(stmt.declaration)
        }
      } else if (types.isExportDefaultDeclaration(stmt)) {
        const decl = stmt.declaration

        if (types.isFunctionDeclaration(decl)) {
          const name = decl.id ? decl.id.name : 'default'
          const sym = mod_scope.declare(name, 'function', { owner: { type: 'none' } })

          top_level.set(name, sym)

          functions.push({ symbol_id: sym, fn_node: decl })
        } else if (types.isExpression(decl)) {
          const sym = mod_scope.declare('default', 'module', { owner: { type: 'global' } })

          top_level.set('default', sym)

          variables.push({ symbol_id: sym, init: decl })
        }
      }
    }

    drafts.set(mod_id, { node: mod, scope: mod_scope, top_level, functions, variables })
  }

  // === ПРОХОД 2: Связывание импортов и разбор тел функций и глобальных блоков ===
  const parsed_modules = new Map<ModuleId, ParsedModule>()

  for (const mod_id of graph.order) {
    const draft = drafts.get(mod_id)!

    const make_ctx = (self_ctx_sym: SymbolId | null): ParseContext => {
      const ctx: ParseContext = {
        module_id: mod_id,
        symbols,
        node_ids,
        root_ctx_sym,
        self_ctx_sym,
        alloc_node_id: () => node_ids.allocate(),
        lower_expression: (expr, s) => lower_expression(expr, s, ctx),
        lower_jsx_element: (jsx, s) => lower_jsx_root(jsx, s, ctx),
      }

      return ctx
    }

    const base_ctx = make_ctx(null)

    // 1. Привязываем все импорты модуля к готовым SymbolId из модулей-источников
    for (const [local_name, link] of draft.node.imports) {
      if (link.kind === 'external') {
        draft.scope.declare(local_name, 'external')
        continue
      }

      const origin_draft = drafts.get(link.module)

      if (!origin_draft) {
        return new Error(`Unparsed origin module ${link.module} for import "${local_name}"`)
      }

      const origin_sym = origin_draft.top_level.get(link.name)

      if (origin_sym === undefined) {
        return new Error(`Symbol "${link.name}" not found in module ${origin_draft.node.path}`)
      }

      draft.scope.bind(local_name, origin_sym)
    }

    // 2. Разбираем инициализаторы верхнеуровневых переменных модуля
    for (const v of draft.variables) {
      if (!v.init) {
        continue
      }

      const lowered = base_ctx.lower_expression(v.init, draft.scope)

      if (lowered instanceof Error) {
        return lowered
      }

      const prev = symbols.get(v.symbol_id)

      // Обновляем initializer у символа через внутреннюю запись (или переопределяем)
      Object.assign(prev, { initializer: lowered })
    }

    // 3. Разбираем тела всех функций и компонентов модуля
    for (const fn_entry of draft.functions) {
      const temp_self = symbols.declare({
        module: mod_id,
        name: '$self',
        kind: 'local_ctx',
        owner: { type: 'none' },
      })
      const out_nested_js: string[] = []

      const parsed_fn = parse_function_body(fn_entry.fn_node, draft.scope, make_ctx(temp_self), symbols, out_nested_js, local_scopes)

      if (parsed_fn instanceof Error) {
        return parsed_fn
      }

      const prev = symbols.get(fn_entry.symbol_id)

      js_blocks.push(...out_nested_js)

      Object.assign(prev, { functional: parsed_fn })
    }

    // 4. Ищем глобальный вызов $(...) на верхнем уровне модуля (точка входа приложения)
    let global_scope_node: Extract<SurfaceHIR, { kind: 'reactive-scope' }> | null = null

    for (const stmt of draft.node.ast.program.body) {
      let expr: types.CallExpression | null = null

      if (types.isExpressionStatement(stmt) && types.isCallExpression(stmt.expression)) {
        expr = stmt.expression
      } else if (types.isVariableDeclaration(stmt)) {
        for (const d of stmt.declarations) {
          if (d.init && types.isCallExpression(d.init) && types.isIdentifier(d.init.callee, { name: '$' })) {
            expr = d.init
          }
        }
      }

      if (types.isCallExpression(expr) && types.isIdentifier(expr.callee, { name: '$' })) {
        if (global_scope_node !== null) {
          return new Error(`Multiple global "$()" scopes in module ${draft.node.path}`)
        }

        if (expr.arguments.length !== 1) {
          return new Error(`Global "$()" expects 1 JSX argument, got ${expr.arguments.length}`)
        }

        const arg = expr.arguments[0]

        if (!types.isJSXElement(arg) && !types.isJSXFragment(arg)) {
          return new Error(`Global "$()" expects JSX element or fragment, got ${arg.type}`)
        }

        const body = base_ctx.lower_jsx_element(arg, draft.scope)

        if (body instanceof Error) {
          return body
        }

        global_scope_node = {
          id: base_ctx.alloc_node_id(),
          kind: 'reactive-scope',
          self: root_ctx_sym,
          is_global: true,
          body,
        }
      }
    }

    parsed_modules.set(mod_id, {
      id: mod_id,
      path: draft.node.path,
      top_level_symbols: draft.top_level,
      global_scope_node,
    })
  }

  // === ПРОХОД 3: Собираем внешние импорты, обычные JS-функции и верхнеуровневый JS-код в топологическом порядке ===
  const external_imports_by_pkg = new Map<string, Set<string>>()

  for (const mod_id of graph.order) {
    const draft = drafts.get(mod_id)!

    draft.scope.bind('$self', root_ctx_sym)

    const make_ctx = (self_ctx_sym: SymbolId | null): ParseContext => {
      const ctx: ParseContext = {
        module_id: mod_id,
        symbols,
        node_ids,
        root_ctx_sym,
        self_ctx_sym,
        alloc_node_id: () => node_ids.allocate(),
        lower_expression: (expr, s) => lower_expression(expr, s, ctx),
        lower_jsx_element: (jsx, s) => lower_jsx_root(jsx, s, ctx),
      }

      return ctx
    }

    const base_ctx = make_ctx(null)

    // 1. Внешние импорты (например, import { core, operators, collections } from "@stillflow/engine")
    for (const [local_name, link] of draft.node.imports) {
      if (link.kind !== 'external') continue
      let specifiers = external_imports_by_pkg.get(link.specifier)

      if (!specifiers) {
        specifiers = new Set<string>()
        external_imports_by_pkg.set(link.specifier, specifiers)
      }

      if (link.imported_name === 'default') {
        specifiers.add(`default as ${local_name}`)
      } else if (link.imported_name === local_name) {
        specifiers.add(local_name)
      } else {
        specifiers.add(`${link.imported_name} as ${local_name}`)
      }
    }

    // 2. Верхнеуровневые операторы и обычные JS-функции модуля (в порядке их объявления в файле)
    for (const stmt of draft.node.ast.program.body) {
      if (types.isImportDeclaration(stmt) || types.isExportAllDeclaration(stmt) || (types.isExportNamedDeclaration(stmt) && stmt.source !== null) || stmt.type.startsWith('TS')) {
        continue
      }

      // Снимаем export / export default обёртку, если она есть
      const inner_stmt = types.isExportNamedDeclaration(stmt) && stmt.declaration
        ? stmt.declaration
        : types.isExportDefaultDeclaration(stmt)
          ? stmt.declaration
          : stmt

      // Если это объявление функции — проверяем, компонент это или обычная JS-функция
      if (types.isFunctionDeclaration(inner_stmt) && inner_stmt.id) {
        const sym_id = draft.top_level.get(inner_stmt.id.name)
        const fn_info = sym_id !== undefined ? symbols.get(sym_id).functional : undefined

        if (fn_info?.is_component || fn_info?.body.some((n) => n.kind !== 'patch')) {
          continue
        }

        js_blocks.push(emit_renamed_js(inner_stmt, draft.scope, symbols, base_ctx, local_scopes))

        continue
      }

      // Если это переменная (const fn = () => ..., const Fabric = $(...), const items = ...)
      if (types.isVariableDeclaration(inner_stmt)) {
        for (const decl of inner_stmt.declarations) {
          if (!types.isIdentifier(decl.id) && !types.isObjectPattern(decl.id)) continue

          // Случай А: const Comp = () => <div /> (компонент) -> пропускаем
          if (types.isIdentifier(decl.id)) {
            const sym_id = draft.top_level.get(decl.id.name)

            if (sym_id !== undefined && symbols.get(sym_id).functional?.is_component) {
              continue
            }
          }

          // Случай Б: const Fabric = $(<BenchmarkApplicationView />) -> связываем с mount_app
          if (
            types.isIdentifier(decl.id) &&
            decl.init &&
            types.isCallExpression(decl.init) &&
            types.isIdentifier(decl.init.callee, { name: '$' })
          ) {
            const sym_id = draft.top_level.get(decl.id.name)!
            const mangled_name = symbols.mangle(sym_id)
            const root_name = symbols.mangle(root_ctx_sym)

            js_blocks.push(`let ${root_name}; const ${mangled_name} = ($p) => { ${root_name} = mount_app($p, (d) => ${root_name}?.(d)); return ${root_name}; };`)

            continue
          }

          // Случай В: обычная переменная или стрелочная JS-функция (const stillflow = ..., const items = ...)
          const single_decl = types.variableDeclaration(inner_stmt.kind, [decl])

          js_blocks.push(emit_renamed_js(single_decl, draft.scope, symbols, base_ctx, local_scopes))
        }

        continue
      }

      // Любой другой верхнеуровневый вызов (Fabric(document.body), stillflow.commit() и т.д.)
      if (types.isStatement(inner_stmt)) {
        js_blocks.push(emit_renamed_js(inner_stmt, draft.scope, symbols, base_ctx, local_scopes))
      }
    }
  }

  const external_import_lines = Array.from(external_imports_by_pkg.entries()).map(
    ([pkg, specs]) => `import { ${Array.from(specs).join(', ')} } from ${JSON.stringify(pkg)};`
  )

  return {
    symbols,
    node_ids,
    local_scopes,
    modules: parsed_modules,
    entry: graph.entry,
    raw_top_level_js: [...external_import_lines, ...js_blocks].join('\n'),
    raw_js_functions: String(),
  }
}

/**
 * Разбирает параметры (позиционные Identifier и деструктуризацию ObjectPattern)
 * и тело функции/компонента в SurfaceHIR.
 */
function parse_function_body(
  fn_node: types.FunctionDeclaration | types.FunctionExpression | types.ArrowFunctionExpression,
  parent_scope: LexicalScope,
  ctx: ParseContext,
  symbols: SymbolTable,
  out_nested_js: string[],
  local_scopes: readonly LocalReactiveScopeEntry[]
): NonNullable<ReturnType<SymbolTable['get']>['functional']> | Error {
  const fn_scope = parent_scope.child({ is_boundary: true })
  const params: SymbolId[] = []
  const locals: SymbolId[] = []

  for (let idx = 0; idx < fn_node.params.length; idx++) {
    const param = fn_node.params[idx]

    if (types.isIdentifier(param)) {
      params.push(fn_scope.declare(param.name, 'param'))

      continue
    }

    // Поддержка деструктуризации параметров: function Comp({ a, b = 10 })
    if (types.isObjectPattern(param)) {
      const synthetic_param = fn_scope.declare(`$props_${idx}`, 'param')

      params.push(synthetic_param)

      for (const prop of param.properties) {
        if (!types.isObjectProperty(prop) || !types.isIdentifier(prop.key)) {
          return new Error('Unsupported property pattern in destructured parameter')
        }

        const key_name = prop.key.name
        const member_access: ExpressionIR = {
          kind: 'member',
          object: { kind: 'symbol-ref', id: synthetic_param },
          property: key_name,
          computed: false,
        }

        if (types.isIdentifier(prop.value)) {
          fn_scope.declare(prop.value.name, 'macro_let', { initializer: member_access })
        } else if (types.isAssignmentPattern(prop.value) && types.isIdentifier(prop.value.left)) {
          const fallback = ctx.lower_expression(prop.value.right, fn_scope)

          if (fallback instanceof Error) {
            return fallback
          }

          const with_default: ExpressionIR = {
            kind: 'conditional',
            test: {
              kind: 'binary',
              operator: '!==',
              left: member_access,
              right: { kind: 'literal', value: undefined },
            },
            consequent: member_access,
            alternate: fallback,
          }

          fn_scope.declare(prop.value.left.name, 'macro_let', { initializer: with_default })
        } else {
          return new Error('Nested destructuring in function parameters is not supported yet')
        }
      }

      continue
    }

    if (types.isAssignmentPattern(param) && types.isIdentifier(param.left)) {
      params.push(fn_scope.declare(param.left.name, 'param'))
      continue
    }

    return new Error(`Unsupported parameter pattern: ${param.type}`)
  }

  const fn_raw_code = generate(fn_node.body).code

  let has_jsx = false

  types.traverseFast(fn_node.body, (n) => {
    if (types.isJSXElement(n) || types.isJSXFragment(n)) {
      has_jsx = true
    }
  })

  if (!has_jsx && !fn_raw_code.includes('$patch')) {
    return { params, locals, body: [], is_component: false, raw_js: generate(unwrap(fn_node)).code }
  }

  // Если стрелочная функция без фигурных скобок: const Comp = (a) => <div>{a}</div>
  if (!types.isBlockStatement(fn_node.body)) {
    const expr = ctx.lower_expression(fn_node.body, fn_scope)

    if (expr instanceof Error) {
      return expr
    }

    const is_component = expr.kind === 'jsx-expr'
    const body: SurfaceHIR[] = is_component ? [...expr.body] : [{ id: ctx.alloc_node_id(), kind: 'text', expression: expr }]

    const { code } = generate(unwrap(fn_node))

    return { params, locals, body, is_component, raw_js: code }
  }

  // Разбираем операторы внутри тела функции
  const body: SurfaceHIR[] = []

  let is_component = false

  // Предварительный hoisting всех вложенных FunctionDeclaration внутри компонента (SubCard, Header, helper, fib)
  const hoisted_nested_fns = new Map<types.FunctionDeclaration, SymbolId>()

  for (const stmt of fn_node.body.body) {
    if (types.isFunctionDeclaration(stmt) && stmt.id) {
      const sym = fn_scope.declare(stmt.id.name, 'function', { owner: { type: 'none' } })
      hoisted_nested_fns.set(stmt, sym)
    }
  }


  for (const stmt of fn_node.body.body) {
    if (types.isVariableDeclaration(stmt)) {
      for (const decl of stmt.declarations) {
        if (!types.isIdentifier(decl.id)) {
          return new Error('Destructuring in local variable declaration is not supported yet')
        }

        const init = decl.init ? ctx.lower_expression(decl.init, fn_scope) : undefined

        if (init instanceof Error) {
          return init
        }

        // Если локальная переменная объявлена через const x = ..., регистрируем как macro_let
        // (или обычную локальную переменную, если она мутируется через $patch)
        const sym = fn_scope.declare(decl.id.name, 'macro_let', { initializer: init })
        locals.push(sym)
      }

      continue
    }

    // Вызов директивы $patch($self | $root, expr)
    if (
      types.isExpressionStatement(stmt) &&
      types.isCallExpression(stmt.expression) &&
      types.isIdentifier(stmt.expression.callee, { name: '$patch' })
    ) {
      const call = stmt.expression

      if (call.arguments.length !== 2) {
        return new Error(`"$patch" expects 2 arguments ($root|$self, mutationExpr), got ${call.arguments.length}`)
      }

      const [ctx_arg, mut_arg] = call.arguments

      if (!types.isIdentifier(ctx_arg) || (ctx_arg.name !== '$root' && ctx_arg.name !== '$self')) {
        return new Error('First argument of "$patch" must be "$root" or "$self"')
      }

      if (!types.isExpression(mut_arg)) {
        return new Error('Second argument of "$patch" must be an expression')
      }

      const target_ctx = ctx_arg.name === '$root' ? ctx.root_ctx_sym : ctx.self_ctx_sym

      if (target_ctx === null) {
        return new Error('"$patch($self, ...)" used outside of local reactive scope')
      }

      const lowered_mut = ctx.lower_expression(mut_arg, fn_scope)

      if (lowered_mut instanceof Error) return lowered_mut

      const mutated_vars =
        types.isAssignmentExpression(mut_arg)
          ? extract_mutated_symbols(mut_arg.left, fn_scope)
          : types.isUpdateExpression(mut_arg) && types.isLVal(mut_arg.argument)
            ? extract_mutated_symbols(mut_arg.argument, fn_scope)
            : extract_mutated_symbols(mut_arg as types.LVal, fn_scope)

      // Если мутируемая переменная была объявлена как macro_let, переключаем её kind на 'module'
      // (мутируемое состояние), чтобы инлайнер не подставлял её начальное значение как константу!
      for (const var_id of mutated_vars) {
        const info = symbols.get(var_id)

        if (info.kind === 'macro_let') {
          Object.assign(info, { kind: 'module' })
        }
      }

      body.push({
        id: ctx.alloc_node_id(),
        kind: 'patch',
        target_ctx,
        expression: lowered_mut,
        mutated_vars,
      })
      continue
    }

    // Вложенная функция или компонент внутри тела (SubCard, Header, helper, fib)
    if (types.isFunctionDeclaration(stmt) && stmt.id) {
      const fn_name = stmt.id.name

      let has_jsx = false

      types.traverseFast(stmt.body, (n) => {
        if (types.isJSXElement(n) || types.isJSXFragment(n)) {
          has_jsx = true
        }
      })

      if (has_jsx) {
        // Вложенный JSX-компонент (SubCard, Header): регистрируем и разбираем для инлайнинга
        const nested_sym = hoisted_nested_fns.get(stmt)!
        const parsed_nested = parse_function_body(stmt, fn_scope, ctx, symbols, out_nested_js, local_scopes)

        if (parsed_nested instanceof Error) {
          return parsed_nested
        }

        Object.assign(symbols.get(nested_sym), { functional: parsed_nested })
      } else {
        // Вложенная обычная JS-функция (helper, fib): регистрируем на уровне модуля и выносим как JS-функцию
        const hoisted_sym = hoisted_nested_fns.get(stmt)!

        out_nested_js.push(emit_renamed_js(stmt, fn_scope, symbols, ctx, local_scopes))

        void hoisted_sym
      }

      continue
    }

    // ReturnStatement с JSX: return <div>...</div>
    if (types.isReturnStatement(stmt) && stmt.argument) {
      const ret_arg = unwrap(stmt.argument)

      const is_dollar_call =
        types.isCallExpression(ret_arg) && types.isIdentifier(ret_arg.callee, { name: '$' })

      if (is_dollar_call) {
        return { params, locals, body: [], is_component: false, raw_js: generate(unwrap(fn_node)).code }
      }

      if (types.isJSXElement(ret_arg) || types.isJSXFragment(ret_arg)) {
        is_component = true

        const jsx_nodes = ctx.lower_jsx_element(ret_arg, fn_scope)

        if (jsx_nodes instanceof Error) {
          return jsx_nodes
        }

        body.push(...jsx_nodes)
      } else {
        is_component = false

        const expr = ctx.lower_expression(ret_arg, fn_scope)

        if (expr instanceof Error) {
          return expr
        }

        if (expr.kind === 'jsx-expr') {
          is_component = true
          body.push(...expr.body)
        } else {
          is_component = false
          body.push({ id: ctx.alloc_node_id(), kind: 'text', expression: expr })
        }
      }

      continue
    }

    // Любые другие императивные JS-операторы внутри функции (if/for/вызовы без возврата)
    if (!stmt.type.startsWith('TS')) {
      const { code } = generate(stmt, { concise: true })
      // Сохраняем как сырой узел или обрабатываем по необходимости
      void code
    }
  }

  const { code } = generate(unwrap(fn_node))

  return { params, locals, body, is_component, raw_js: code }
}
