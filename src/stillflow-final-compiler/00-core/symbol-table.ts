import { IdGenerator, type ModuleId, type SymbolId } from "@/stillflow-final-compiler/00-core/ids"
import type { ExpressionIR } from "@/stillflow-final-compiler/00-core/ir.expression"
import type { SurfaceHIR } from "@/stillflow-final-compiler/00-core/hir.surface"

export type SymbolKind =
  | 'external'
  | 'module'
  | 'function'
  | 'param'
  | 'macro_let'
  | 'for_item'
  | 'for_index'
  | 'root_ctx'
  | 'self_ctx'

export type ReactiveOwner =
  | { readonly type: 'none' }
  | { readonly type: 'global' }
  | { readonly type: 'local', readonly id: SymbolId }

export interface SymbolInfo {
  readonly id: SymbolId
  readonly module: ModuleId
  readonly name: string
  readonly kind: SymbolKind
  readonly owner: ReactiveOwner

  readonly initializer?: ExpressionIR

  readonly functional?: {
    readonly params: readonly SymbolId[]
    readonly locals: readonly SymbolId[]
    readonly body: readonly SurfaceHIR[]
    readonly is_component: boolean
    readonly raw_js?: string
  }
}

export class SymbolTable {
  private readonly _generator = new IdGenerator()
  private readonly _table = new Map<SymbolId, SymbolInfo>()

  public declare(info: Omit<SymbolInfo, 'id'>): SymbolId {
    const id = this._generator.allocate<SymbolId>()

    this._table.set(id, { id, ...info })

    return id
  }

  public clone(old_id: SymbolId, override?: Partial<Omit<SymbolInfo, 'id'>>): SymbolId {
    const prev = this.get(old_id)

    return this.declare({ ...prev, ...override })
  }

  public get(id: SymbolId): SymbolInfo {
    const info = this._table.get(id)

    if (info === undefined) {
      throw new Error(`SymbolId ${id} not found`)
    }

    return info
  }

  public mangle(id: SymbolId): string {
    const info = this.get(id)

    if (info.kind === 'external' || info.kind === 'root_ctx' || info.kind === 'self_ctx') {
      return info.name
    }

    return `${info.name}_m${info.module}_${info.id}`;
  }
}