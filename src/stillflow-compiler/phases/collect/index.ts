import { sequence } from '@/stillflow-compiler/combinators'
import type { AnnotatedNode } from '@/stillflow-compiler/phases/desugaring'
import type { CollectContext, CollectedBranch, CollectedNode, CollectStep, CollectSummary, DirtyEntry } from './types'
import { analyze_expression_dirty } from './passes/analyze-dirty'
import { guard_component_recursion_pass } from './passes/guard-recursion'
import { collect_node_refs_pass } from './passes/collect-node-refs'
import { Component } from '@/stillflow-compiler/abstracts/vm.target'
import { build_prop_substitutions, substitute_annotated_tree } from '@/stillflow-compiler/phases/collect/passes/expand-component'

const collect_single_step: CollectStep = sequence(
  guard_component_recursion_pass,
  collect_node_refs_pass
)

const compiled_cache = new Map<string, AnnotatedNode>()

export function collect_tree(root: AnnotatedNode, components: Map<string, Component>, compile_body: (jsx: unknown) => AnnotatedNode): { tree: CollectedNode, summary: CollectSummary } {
  const expressions: Array<{ id: number, code: string }> = []
  const expression_cache = new Map<string, number>()
  const dirty_checks: DirtyEntry[] = []

  const intern_expression = (code: string): number => {
    const cached = expression_cache.get(code)

    if (cached !== undefined) {
      return cached
    }

    const id = expressions.length

    expressions.push({ id, code })
    expression_cache.set(code, id)

    return id
  }

  const allocate_dirty = (code: string, active_locals: ReadonlySet<string>): DirtyEntry => {
    const expression_id = intern_expression(code)
    const analyzed = analyze_expression_dirty(code, active_locals)
    const bit = dirty_checks.length
    const mask = 1 << (bit % 31)

    const entry: DirtyEntry = {
      bit,
      mask,
      kind: analyzed.kind,
      expression_id,
      code,
      root_ref: analyzed.root_ref,
      field_path: analyzed.field_path,
    }

    dirty_checks.push(entry)

    return entry
  }

  const make_context = (active_locals: ReadonlySet<string>, ancestor_components: readonly string[]): CollectContext => ({
    active_locals,
    ancestor_components,

    intern_expression,
    allocate_dirty,
    with_scope: (nextLocals, nextAncestors) => make_context(nextLocals, nextAncestors),
  })

  const ctx_root = make_context(new Set(), [])

  const walk = (node: AnnotatedNode, ctx: CollectContext): CollectedNode => {
    // 0. Макро-раскрытие компонента (если он есть в реестре и не является рекурсивным вызовом)
    if (node.verdicts.kind === 'Component' && node.node.kind === 'Component') {
      const comp_name = node.node.name;
      const is_recursive = ctx.ancestor_components.includes(comp_name);

      if (!is_recursive) {
        const def = components.get(comp_name);
        if (def) {
          let cached_body = compiled_cache.get(comp_name)

          if (!cached_body) {
            cached_body = compile_body(def.body)
            compiled_cache.set(comp_name, cached_body)
          }

          const subs = build_prop_substitutions(node, def);
          const inlined_node = substitute_annotated_tree(cached_body, subs);
          const child_ctx = ctx.with_scope(ctx.active_locals, [
            ...ctx.ancestor_components,
            comp_name,
          ])

          return walk(inlined_node, child_ctx);
        }
      }
    }

    // 1. Расширяем область видимости JSX-переменных из <let ... /> текущего узла
    const next_locals = new Set(ctx.active_locals)

    for (const v of node.desugar_meta.declarations) {
      intern_expression(v.initializer)

      next_locals.add(v.name)
    }

    // 2. Обновляем стек компонентов-предков для защиты от рекурсивного зацикливания
    const next_ancestors =
      node.verdicts.kind === 'Component' && node.node.kind === 'Component'
        ? [...ctx.ancestor_components, node.node.name]
        : ctx.ancestor_components

    const scoped_ctx = ctx.with_scope(next_locals, ctx.ancestor_components)
    const child_ctx = ctx.with_scope(next_locals, next_ancestors)

    const initial: CollectedNode = {
      annotated: node,
      collected_meta: {
        expression_ids: [],
        node_dirty_mask: 0,
        referenced_locals: [],
        ancestor_components: ctx.ancestor_components,
        is_recursive_component: false,
      },
      children: []
    }

    const annotated = collect_single_step(initial, scoped_ctx) ?? initial

    // 3. Если компонент рекурсивный — не проваливаемся в бесконечный обход его шаблона
    const children = annotated.collected_meta.is_recursive_component
      ? []
      : node.children.map(child => walk(child, child_ctx))

    const branches: readonly CollectedBranch[] | undefined = node.desugar_meta.branches?.map(branch => ({
      condition: branch.condition,
      refs: branch.refs,
      children: branch.children.map((child) => walk(child, scoped_ctx)),
    }));

    return {
      annotated: node,
      collected_meta: annotated.collected_meta,
      children,
      branches,
    }
  }

  return {
    tree: walk(root, ctx_root),
    summary: { expressions, dirty_checks },
  }
}

export type * from './types'
