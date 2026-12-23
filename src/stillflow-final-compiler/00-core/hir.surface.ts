import type { NodeId, SymbolId } from "@/stillflow-final-compiler/00-core/ids"
import type { ExpressionIR } from "@/stillflow-final-compiler/00-core/ir.expression"

export type SurfaceHIR =
  | {
    readonly id: NodeId,
    readonly kind: 'element',
    readonly tag: string,
    readonly attributes: Array<{ name: string, value: ExpressionIR }>,
    readonly children: readonly SurfaceHIR[]
  }
  | { readonly id: NodeId, readonly kind: 'text', readonly expression: ExpressionIR }
  | { readonly id: NodeId, readonly kind: 'if', readonly branches: Array<{ readonly test: ExpressionIR | null, readonly body: SurfaceHIR[] }> }
  | {
    readonly id: NodeId,
    readonly kind: 'for',
    readonly collection: ExpressionIR,
    readonly item: SymbolId,
    readonly index: SymbolId,
    readonly body: readonly SurfaceHIR[]
  }
  | { readonly id: NodeId, readonly kind: 'mount', readonly it: ExpressionIR }
  | { readonly id: NodeId, readonly kind: 'target', readonly target_id: string, readonly body: readonly SurfaceHIR[] }
  | { readonly id: NodeId, readonly kind: 'reactive-scope', readonly self: SymbolId, readonly is_global: boolean, readonly body: readonly SurfaceHIR[] }
  | { readonly id: NodeId, readonly kind: 'call-node', readonly callee: SymbolId, readonly args: readonly ExpressionIR[] }
  | {
    readonly id: NodeId
    readonly kind: 'patch'
    readonly target_ctx: SymbolId            // SymbolId от $self или $root
    readonly expression: ExpressionIR        // Например: x += 10
    readonly mutated_vars: readonly SymbolId[] // [SymbolId(x)] — извлекается парсером из левой части присваивания!
  }
