import type { SlotId } from '@/stillflow-final-compiler/00-core/ids'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { BlockEmitter, DesugarContext } from '../context'
import { IfFlags } from '@/stillflow-final-compiler/00-core/hir.core'

export function desugar_if(
  node: Extract<SurfaceHIR, { kind: 'if' }>,
  has_next_sibling: boolean,
  is_exclusive: boolean,
  emitter: BlockEmitter,
  ctx: DesugarContext,
  parent_slot: SlotId | null = null
): void {
  const anchor_slot: SlotId = ctx.alloc_slot()
  const mask = ctx.get_mask(node.id)

  const branches = node.branches.map(branch => ({
    test: branch.test,
    body: ctx.desugar_block(branch.body, null),
  }))

  let flags = IfFlags.NONE

  if (is_exclusive) {
    flags |= IfFlags.IS_EXCLUSIVE
  }

  if (branches.some(branch => branch.body.unmount.length > 0)) {
    flags |= IfFlags.HAS_UNMOUNT
  }

  emitter.mount.push({
    kind: 'AllocSlot',
    slot: anchor_slot,
  })

  emitter.mount.push({
    kind: 'MountBranch',
    anchor_slot,
    branches,
    flags,
    parent_slot,
    has_next_sibling,
  })

  if (mask !== 0 || branches.some(b => b.body.patch.length > 0)) {
    emitter.patch.push({
      kind: 'PatchBranch',
      mask,
      parent_slot,
      anchor_slot,
      branches,
      flags,
      has_next_sibling,
    })
  }

  emitter.unmount.push({
    kind: 'DisposeSlot',
    slot: anchor_slot,
  })
}
