import { IdGenerator, type NodeId, type SlotId, type SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { CoreBlock } from '@/stillflow-final-compiler/00-core/hir.core'
import type { SymbolTable } from '@/stillflow-final-compiler/00-core/symbol-table'
import type { InlinedProject } from '@/stillflow-final-compiler/04-inliner/inline-hir'
import type { AnalysisTable } from '@/stillflow-final-compiler/05-analysis/analyze-reactivity'
import { BlockEmitter, type DesugarContext } from './context'
import { desugar_element } from './handlers/element'
import { desugar_if } from './handlers/if'
import { desugar_for } from './handlers/for'

export interface DesugaredLocalScope {
  readonly id: NodeId
  readonly self: SymbolId
  readonly body: CoreBlock
}

export interface DesugaredFunction {
  readonly symbol_id: SymbolId
  readonly params: readonly SymbolId[]
  readonly body: CoreBlock
}

export interface DesugaredProject {
  readonly symbols: SymbolTable
  readonly entry_self: SymbolId
  readonly entry_block: CoreBlock
  readonly functions: ReadonlyMap<SymbolId, DesugaredFunction>
  readonly local_scopes: readonly DesugaredLocalScope[]
}

export function desugar_project(
  inlined: InlinedProject,
  analysis: AnalysisTable
): DesugaredProject | Error {
  const { symbols, entry_scope, retained_functions } = inlined
  const slots = new IdGenerator()

  const ctx: DesugarContext = {
    symbols,
    analysis,
    slots,
    alloc_slot: () => slots.allocate<SlotId>(),
    get_mask: (id: NodeId) => analysis.dirty_masks.get(id) ?? 0,
    is_static: (id: NodeId) => analysis.static_nodes.has(id),
    is_clonable: (id: NodeId) => analysis.clonable_nodes.has(id),
    desugar_block: (nodes: readonly SurfaceHIR[], parent_slot: SlotId | null) =>
      desugar_nodes(nodes, parent_slot),
  }

  function desugar_nodes(
    nodes: readonly SurfaceHIR[],
    parent_slot: SlotId | null
  ): CoreBlock {
    const emitter = new BlockEmitter()
    // Если parent_slot !== null и у него ровно 1 ребёнок -> этот ребёнок занимает контейнер эксклюзивно
    const single_in_parent = parent_slot !== null && nodes.length === 1

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]
      const has_next_sibling = i < nodes.length - 1
      const is_exclusive = single_in_parent

      switch (node.kind) {
        case 'element':
          desugar_element(node, parent_slot, has_next_sibling, emitter, ctx)
          break

        case 'text': {
          const slot = ctx.alloc_slot()
          const mask = ctx.get_mask(node.id)

          emitter.mount.push({ kind: 'AllocSlot', slot })
          emitter.mount.push({
            kind: 'CreateText',
            slot,
            expression: node.expression,
            parent_slot,
            has_next_sibling,
          })

          if (mask !== 0) {
            emitter.patch.push({
              kind: 'PatchText',
              mask,
              slot,
              expression: node.expression,
            })
          }

          break
        }

        case 'if':
          desugar_if(node, has_next_sibling, is_exclusive, emitter, ctx, parent_slot)
          break

        case 'for':
          desugar_for(node, has_next_sibling, is_exclusive, emitter, ctx, parent_slot)
          break

        case 'mount': {
          const anchor_slot = ctx.alloc_slot()
          const mask = ctx.get_mask(node.id)

          emitter.mount.push({ kind: 'AllocSlot', slot: anchor_slot })
          emitter.mount.push({
            kind: 'MountDynamic',
            anchor_slot,
            expression: node.it,
            has_next_sibling: !single_in_parent,
            parent_slot
          })

          if (mask !== 0) {
            emitter.patch.push({
              kind: 'PatchDynamic',
              mask,
              anchor_slot,
              expression: node.it,
              has_next_sibling: !single_in_parent
            })
          }

          emitter.unmount.push({ kind: 'DisposeSlot', slot: anchor_slot })

          break
        }

        case 'target': {
          const host_slot = ctx.alloc_slot()
          const body = desugar_nodes(node.body, null)

          emitter.mount.push({ kind: 'AllocSlot', slot: host_slot })
          emitter.mount.push({
            kind: 'SwitchTarget',
            host_slot,
            target_id: node.target_id,
            body,
            has_next_sibling,
          })

          emitter.unmount.push(...body.unmount)

          emitter.unmount.push({ kind: 'DisposeSlot', slot: host_slot })

          break
        }

        case 'reactive-scope': {
          const body = desugar_nodes(node.body, parent_slot)

          emitter.mount.push(...body.mount)
          emitter.patch.push(...body.patch)
          emitter.unmount.push(...body.unmount)
          break
        }

        case 'call-node': {
          const anchor_slot = ctx.alloc_slot()
          const mask = ctx.get_mask(node.id)

          emitter.mount.push({ kind: 'AllocSlot', slot: anchor_slot })

          emitter.mount.push({
            kind: 'InvokeRecursive',
            anchor_slot,
            fn: node.callee,
            args: node.args,
            has_next_sibling,
            parent_slot,
          })

          emitter.patch.push({
            kind: 'PatchRecursive',
            mask,
            anchor_slot,
            fn: node.callee,
            args: node.args,
          })

          emitter.unmount.push({ kind: 'DisposeSlot', slot: anchor_slot })

          break
        }

        case 'patch': {
          const mask = analysis.patch_masks.get(node.id) ?? 0
          emitter.patch.push({
            kind: 'ExecPatch',
            mask,
            target_ctx: node.target_ctx,
            expression: node.expression,
          })
          break
        }
      }
    }

    return emitter.snapshot()
  }

  // 1. Дешугарим главный входной реактивный блок приложения ($root)
  const entry_block = desugar_nodes(entry_scope.body, null)

  // 2. Дешугарим все неинлайненные функции (рекурсивные и hoistable)
  const functions = new Map<SymbolId, DesugaredFunction>()

  for (const [sym_id, fn] of retained_functions) {
    functions.set(sym_id, {
      symbol_id: sym_id,
      params: fn.params,
      body: desugar_nodes(fn.body, null),
    })
  }

  const local_scopes: DesugaredLocalScope[] = inlined.local_scopes.map((ls) => ({
    id: ls.id,
    self: ls.self,
    body: desugar_nodes(ls.body, null),
  }))

  return {
    symbols,
    entry_self: entry_scope.self,
    entry_block,
    functions,
    local_scopes
  }
}
