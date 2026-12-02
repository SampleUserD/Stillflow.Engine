import type { Component } from '@/stillflow-compiler/abstracts/vm.target'
import type { AnnotatedNode } from '@/stillflow-compiler/phases/desugaring'
import { Collector } from './origins/collector'
import { Frame } from './origins/frame'
import { resolve_node_collection } from './passes/resolve-collection'
import { resolve_component } from './passes/resolve-component'
import type {
  CollectedNode,
  CollectedNodeIfBranch,
  CollectSummary,
  CollectTarget,
} from './types'

export interface CollectOptions {
  readonly components: ReadonlyMap<string, Component>
  readonly compile_element: (element: unknown) => AnnotatedNode
}

export interface CollectOutput {
  readonly root: CollectedNode
  readonly summary: CollectSummary
}

function build_target(node: AnnotatedNode, components: ReadonlyMap<string, Component>): CollectTarget {
  if (node.node.kind === 'Component') {
    const name = node.node.name as string
    const component = components.get(name)

    if (component !== undefined) {
      return {
        type: 'component',
        name,
        callsite: node,
        component,
      }
    }
  }

  return {
    type: 'node',
    node,
  }
}

export function collect(root_node: AnnotatedNode, options: CollectOptions): CollectOutput {
  const collector = new Collector()

  let next_for_id = 1

  const walk = (node: AnnotatedNode, scope: Frame): CollectedNode => {
    // 1. Попытка развернуть компонент (Macro Expansion + Guard от рекурсии)
    const target = build_target(node, options.components)
    const resolution = resolve_component(
      { scope, target, registries: { components: options.components } },
      options.compile_element
    )

    if (resolution !== null) {
      if (resolution.status === 'inlined') {
        return walk(resolution.target, resolution.next)
      }

      // Рекурсивный или внешний компонент сохраняется как граничный узел
      const own = resolve_node_collection(node, scope, collector)

      return {
        type: 'base',
        annotated: node,
        children: [],
        verdicts: {
          has_subtree_dynamics: true,
          has_recursive_component: resolution.status === 'recursive',
        },
        context: {
          expressions_ids: own.expressions_ids,
          dirty_masks: own.dirty_masks,
        },
        dirty: {
          mask: own.node_mask,
        },
      }
    }

    // 2. Расширение лексической области видимости (<let> и <for>)
    let next_scope = scope

    if (node.desugar_meta.declarations.length > 0) {
      next_scope = next_scope.with_locals(
        node.desugar_meta.declarations.map(declaration => declaration.name)
      )
    }

    const is_for = node.verdicts.kind === 'for'
    const for_id = is_for ? next_for_id++ : null

    if (for_id !== null) {
      next_scope = next_scope.enter_for(for_id)
    }

    // 3. Регистрация выражений и битовых масок текущего узла
    const own = resolve_node_collection(node, next_scope, collector)

    // 4. Ветка <if> / <else-if> / <else>
    if (node.verdicts.kind === 'if' && node.desugar_meta.branches !== undefined) {
      const branches: CollectedNodeIfBranch[] = node.desugar_meta.branches.map(
        (branch, index) => {
          const collected_children = branch.children.map(child => walk(child, next_scope))

          if (branch.condition !== null) {
            return {
              has_condition: true,
              condition: own.expressions_ids.get(`branch:${index}`)!,
              children: collected_children,
            }
          }

          return {
            has_condition: false,
            children: collected_children,
          }
        }
      )

      return {
        type: 'if',
        annotated: node,
        children: [],
        branches,
        verdicts: {
          has_subtree_dynamics: true,
          has_recursive_component: false,
        },
        context: {
          expressions_ids: own.expressions_ids,
          dirty_masks: own.dirty_masks,
        },
        dirty: {
          mask: own.node_mask,
        },
      }
    }

    // 5. Обычный узел / элемент / <for> / фрагмент: рекурсивный обход детей
    const children = node.children.map((child) => walk(child, next_scope))

    const has_subtree_dynamics =
      own.own_has_dynamics ||
      is_for ||
      children.some((c) => c.verdicts.has_subtree_dynamics)

    return {
      type: 'base',
      annotated: node,
      children,
      verdicts: {
        has_subtree_dynamics,
        has_recursive_component: false,
      },
      context: {
        expressions_ids: own.expressions_ids,
        dirty_masks: own.dirty_masks,
      },
      dirty: {
        mask: own.node_mask,
      },
    }
  }

  const root = walk(root_node, Frame.empty())

  return {
    root,
    summary: collector.create_summary(),
  }
}
