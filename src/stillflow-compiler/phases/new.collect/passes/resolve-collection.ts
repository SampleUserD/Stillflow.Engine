import type { AnnotatedNode } from "@/stillflow-compiler/phases/desugaring"
import type { Collector } from "@/stillflow-compiler/phases/new.collect/origins/collector"
import type { Frame } from "@/stillflow-compiler/phases/new.collect/origins/frame"
import type { DirtyMask, ExpressionId } from "@/stillflow-compiler/phases/new.collect/types"

export interface NodeCollectionResult {
  readonly expressions_ids: ReadonlyMap<string, ExpressionId>
  readonly dirty_masks: ReadonlyMap<string, DirtyMask>

  readonly node_mask: DirtyMask

  readonly own_has_dynamics: boolean
}

export function resolve_node_collection(node: AnnotatedNode, scope: Frame, collector: Collector): NodeCollectionResult {
  const expressions_ids = new Map<string, ExpressionId>()
  const dirty_masks = new Map<string, DirtyMask>()

  let node_mask: DirtyMask = 0

  const track = (slot: string, code: string) => {
    const { id, mask } = collector.register(code, scope);

    expressions_ids.set(slot, id)
    dirty_masks.set(slot, mask)

    node_mask |= mask

    // Если мы внутри <for>, сразу обновляем карту масок полей $it для этого цикла
    if (scope.active_for_id !== null) {
      collector.record_for_item_usage(scope.active_for_id, code, mask)
    }
  }

  const ast = node.node

  if (ast.kind === 'Expression') {
    track('text', ast.code)
  } else if (ast.kind === 'DynamicText') {
    track('text', ast.value.code)
  }

  for (const attribute of node.desugar_meta.clean_attributes) {
    if (attribute.type === 'expression') {
      track(`attr:${attribute.name}`, attribute.code);
    } else if (attribute.type === 'spread') {
      track(`spread:0`, attribute.code)
    }
  }

  for (const event of node.desugar_meta.events) {
    const { id } = collector.register(event.handler, scope)

    expressions_ids.set(`event:${event.name}`, id)
  }

  for (const declarartion of node.desugar_meta.declarations) {
    track(`let:${declarartion.name}`, declarartion.initializer)
  }

  if (node.verdicts.kind === 'Component') {
    const entries = node.desugar_meta.clean_attributes.map(attribute => {
      if (attribute.type === 'static') {
        return `${JSON.stringify(attribute.name)}: ${JSON.stringify(attribute.value)}`
      }

      if (attribute.type === 'boolean') {
        return `${JSON.stringify(attribute.name)}: true`
      }

      if (attribute.type === 'expression') {
        return `${JSON.stringify(attribute.name)}: (${attribute.code})`
      }

      return `...(${attribute.code})`;
    })

    track('props', `{ ${entries.join(', ')} }`);
  }

  if (node.desugar_meta.for_specs !== undefined) {
    track('select', node.desugar_meta.for_specs.select_code);
  }

  if (node.desugar_meta.branches !== undefined) {
    node.desugar_meta.branches.forEach((branch, index) => {
      if (branch.condition !== null) {
        track(`branch:${index}`, branch.condition)
      }
    })
  }

  const own_has_dynamics =
    node_mask !== 0 ||
    expressions_ids.size > 0 ||
    node.desugar_meta.events.length > 0

  return {
    expressions_ids,
    dirty_masks,
    node_mask,
    own_has_dynamics,
  }
}