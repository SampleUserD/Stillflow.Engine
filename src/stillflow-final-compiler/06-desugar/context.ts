import { IdGenerator, type NodeId, type SlotId } from '@/stillflow-final-compiler/00-core/ids'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { CoreBlock, CoreMountOp, CorePatchOp, CoreUnmountOp } from '@/stillflow-final-compiler/00-core/hir.core'
import type { SymbolTable } from '@/stillflow-final-compiler/00-core/symbol-table'
import type { AnalysisTable } from '@/stillflow-final-compiler/05-analysis/analyze-reactivity'

export class BlockEmitter {
  public readonly mount: CoreMountOp[] = []
  public readonly patch: CorePatchOp[] = []
  public readonly unmount: CoreUnmountOp[] = []

  public snapshot(): CoreBlock {
    return {
      mount: this.mount,
      patch: this.patch,
      unmount: this.unmount,
    }
  }
}

export interface DesugarContext {
  readonly symbols: SymbolTable
  readonly analysis: AnalysisTable
  readonly slots: IdGenerator

  alloc_slot(): SlotId
  get_mask(id: NodeId): number
  is_static(id: NodeId): boolean
  is_clonable(id: NodeId): boolean
  desugar_block(nodes: readonly SurfaceHIR[], parent_slot: SlotId | null): CoreBlock
}
