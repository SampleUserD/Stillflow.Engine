import type { NodeId, SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { InlinedProject } from '@/stillflow-final-compiler/04-inliner/inline-hir'
import { extract_access_path, type ReactivePathTrie } from '@/stillflow-final-compiler/03-semantics/path-trie'

export interface AnalysisTable {
  // NodeId -> итоговая dirty_mask этого узла (0 = статический узел)
  readonly dirty_masks: ReadonlyMap<NodeId, number>
  // Узлы, которые вообще не зависят от реактивных данных (mask === 0 у себя и у всех потомков)
  readonly static_nodes: ReadonlySet<NodeId>
  // HTML/SVG элементы с неизменной структурой поддерева (кандидаты на MountStaticSubtree / cloneNode)
  readonly clonable_nodes: ReadonlySet<NodeId>
  // Перенесённые из InlinedProject маски самих вызовов $patch
  readonly patch_masks: ReadonlyMap<NodeId, number>
}

interface NodeVerdict {
  readonly mask: number
  readonly is_static: boolean
  readonly is_clonable: boolean
}

export function analyze_reactivity(project: InlinedProject): AnalysisTable {
  const { symbols, entry_scope, retained_functions, path_tries, patch_masks } = project

  const LOOP_VAR_BIT = 1 << 30
  const LOCAL_JS_VAR_BIT = 1 << 29

  const dirty_masks = new Map<NodeId, number>()
  const static_nodes = new Set<NodeId>()
  const clonable_nodes = new Set<NodeId>()

  /**
   * Вычисляет dirty_mask произвольного ExpressionIR внутри текущего реактивного контекста (ctx_sym).
   * Использует PathTrie.resolve_read_mask, чтобы при мутации родителя (user = ...)
   * обновлялись все вложенные пути (user.profile.name).
   */
  const compute_expr_mask = (
    expr: ExpressionIR,
    ctx_sym: SymbolId,
    loop_variables: ReadonlySet<SymbolId>
  ): number => {
    const trie: ReactivePathTrie | undefined = path_tries.get(ctx_sym)

    // Пробуем извлечь статический путь доступа (например, user.profile.name)
    const access_path = extract_access_path(expr)

    if (access_path !== null) {
      const root_id = access_path[0]

      if (loop_variables.has(root_id)) {
        return LOOP_VAR_BIT
      }

      // Проверяем оба контекста: локальный ($self) и глобальный ($root), если символ глобальный
      const info = symbols.get(root_id)

      if (info.owner.type === 'global') {
        const root_trie = find_root_trie(path_tries, symbols)

        return root_trie ? root_trie.resolve_read_mask(access_path) : 0
      }

      if (info.kind === 'module' && info.owner.type !== 'global') {
        return LOCAL_JS_VAR_BIT
      }

      return trie ? trie.resolve_read_mask(access_path) : 0
    }

    switch (expr.kind) {
      case 'literal':
      case 'reactive-expr':
      case 'jsx-expr':
        return 0

      case 'symbol-ref': {
        if (loop_variables.has(expr.id)) return LOOP_VAR_BIT

        const info = symbols.get(expr.id)

        if (info.owner.type === 'global') {
          const root_trie = find_root_trie(path_tries, symbols)
          return root_trie ? root_trie.resolve_read_mask([expr.id]) : 0
        }

        if (info.kind === 'module' && info.owner.type !== 'global') {
          return LOCAL_JS_VAR_BIT
        }

        return trie.resolve_read_mask([expr.id])
      }

      case 'member': {
        let mask = compute_expr_mask(expr.object, ctx_sym, loop_variables)
        if (expr.computed && typeof expr.property !== 'string') {
          mask |= compute_expr_mask(expr.property, ctx_sym, loop_variables)
        }
        return mask
      }

      case 'call': {
        let mask = compute_expr_mask(expr.callee, ctx_sym, loop_variables)
        for (const arg of expr.args) {
          mask |= compute_expr_mask(arg, ctx_sym, loop_variables)
        }
        return mask
      }

      case 'binary':
      case 'assign':
        return (
          compute_expr_mask(expr.left, ctx_sym, loop_variables) |
          compute_expr_mask(expr.right, ctx_sym, loop_variables)
        )

      case 'unary':
      case 'update':
        return compute_expr_mask(expr.argument, ctx_sym, loop_variables)

      case 'conditional':
        return (
          compute_expr_mask(expr.test, ctx_sym, loop_variables) |
          compute_expr_mask(expr.consequent, ctx_sym, loop_variables) |
          compute_expr_mask(expr.alternate, ctx_sym, loop_variables)
        )

      case 'array': {
        let mask = 0

        for (const el of expr.elements) {
          mask |= compute_expr_mask(el, ctx_sym, loop_variables)
        }

        return mask
      }

      case 'object': {
        let mask = 0

        for (const prop of expr.props) {
          mask |= compute_expr_mask(prop.value, ctx_sym, loop_variables)
        }

        return mask
      }

      case 'arrow-fn':
        // Обработчики событий () => ... не перевычисляются при патче атрибута сами по себе
        return 0

      case 'raw-js': {
        let mask = 0

        for (const dep of expr.deps) {
          if (loop_variables.has(dep)) {
            mask |= LOOP_VAR_BIT
            continue
          }

          const info = symbols.get(dep)

          if (info.owner.type === 'global') {
            const root_trie = find_root_trie(path_tries, symbols)

            mask |= root_trie ? root_trie.resolve_read_mask([dep]) : 0
          } else {
            mask |= trie.resolve_read_mask([dep])
          }
        }

        return mask
      }
    }
  }

  /** Восходящий анализ одного узла SurfaceHIR */
  const visit_node = (
    node: SurfaceHIR,
    ctx_sym: SymbolId,
    loop_variables: ReadonlySet<SymbolId>
  ): NodeVerdict => {
    let verdict: NodeVerdict

    switch (node.kind) {
      case 'element': {
        let own_mask = 0

        for (const attr of node.attributes) {
          own_mask |= compute_expr_mask(attr.value, ctx_sym, loop_variables)
        }

        let children_mask = 0
        let all_children_static = true
        let all_children_clonable = true

        for (const child of node.children) {
          const child_verdict = visit_node(child, ctx_sym, loop_variables)
          children_mask |= child_verdict.mask

          if (!child_verdict.is_static) {
            all_children_static = false
          }

          if (!child_verdict.is_clonable) {
            all_children_clonable = false
          }
        }

        const total_mask = own_mask | children_mask
        const is_static = total_mask === 0 && all_children_static
        // Элемент можно запечь в статический каркас (cloneNode), если внутри него нет
        // структурных динамических блоков (<if>, <for>, <mount>, <target>, рекурсивных вызовов)
        const is_clonable = all_children_clonable

        verdict = { mask: total_mask, is_static, is_clonable }
        break
      }

      case 'text': {
        const mask = compute_expr_mask(node.expression, ctx_sym, loop_variables)
        // Текстовый узел (даже динамический {expr}) сохраняет статическую позицию в DOM-каркасе
        verdict = { mask, is_static: mask === 0, is_clonable: true }
        break
      }

      case 'if': {
        let mask = 0

        for (const branch of node.branches) {
          if (branch.test !== null) {
            mask |= compute_expr_mask(branch.test, ctx_sym, loop_variables)
          }

          for (const child of branch.body) {
            const v = visit_node(child, ctx_sym, loop_variables)
            mask |= v.mask
          }
        }
        // Структурное ветвление меняет состав DOM-узлов -> не clonable
        verdict = { mask, is_static: mask === 0, is_clonable: false }
        break
      }

      case 'for': {
        let mask = 0

        const inner_loop_vars = new Set(loop_variables)

        inner_loop_vars.add(node.item)
        inner_loop_vars.add(node.index)

        for (const child of node.body) {
          const v = visit_node(child, ctx_sym, inner_loop_vars)
          mask |= (v.mask & ~LOOP_VAR_BIT) // не поднимаем LOOP_VAR_BIT выше границ его цикла!
        }

        verdict = { mask, is_static: mask === 0, is_clonable: false }
        break
      }

      case 'mount': {
        const mask = compute_expr_mask(node.it, ctx_sym, loop_variables)
        verdict = { mask, is_static: mask === 0, is_clonable: false }
        break
      }

      case 'target': {
        // Барьер таргета: содержимое анализируем, но наружу как clonable не выпускаем!
        let mask = 0

        for (const child of node.body) {
          const v = visit_node(child, ctx_sym, loop_variables)
          mask |= v.mask
        }

        verdict = { mask, is_static: false, is_clonable: false }
        break
      }

      case 'reactive-scope': {
        let mask = 0

        for (const child of node.body) {
          const v = visit_node(child, node.self, loop_variables)
          mask |= v.mask
        }

        verdict = { mask, is_static: mask === 0, is_clonable: false }
        break
      }

      case 'call-node': {
        let mask = 0

        for (const arg of node.args) {
          mask |= compute_expr_mask(arg, ctx_sym, loop_variables)
        }

        verdict = { mask, is_static: false, is_clonable: false }
        break
      }

      case 'patch': {
        const mask = patch_masks.get(node.id) ?? 0
        verdict = { mask, is_static: false, is_clonable: false }
        break
      }
    }

    dirty_masks.set(node.id, verdict.mask)

    if (verdict.is_static) {
      static_nodes.add(node.id)
    }

    if (verdict.is_clonable) {
      clonable_nodes.add(node.id)
    }

    return verdict
  }

  // 1. Анализируем главный реактивный скоуп приложения ($root)
  visit_node(entry_scope, entry_scope.self, new Set())

  // 2. Анализируем все неинлайненные функции (рекурсивные и hoistable)
  for (const fn of retained_functions.values()) {
    const root_ctx = find_root_symbol(symbols)

    for (const child of fn.body) {
      visit_node(child, root_ctx, new Set<SymbolId>(fn.params))
    }
  }

  for (const ls of project.local_scopes) {
    for (const child of ls.body) {
      visit_node(child, ls.self, new Set())
    }
  }

  return {
    dirty_masks,
    static_nodes,
    clonable_nodes,
    patch_masks,
  }
}

function find_root_symbol(symbols: InlinedProject['symbols']): SymbolId {
  // $root всегда регистрируется первым символом с kind === 'root_ctx'
  let id = 0 as SymbolId

  while (true) {
    const info = symbols.get(id)

    if (info.kind === 'root_ctx') {
      return id
    }

    id = (id + 1) as SymbolId
  }
}

function find_root_trie(tries: ReadonlyMap<SymbolId, ReactivePathTrie>, symbols: InlinedProject['symbols']): ReactivePathTrie | undefined {
  return tries.get(find_root_symbol(symbols))
}
