import type { SymbolId } from "@/stillflow-final-compiler/00-core/ids"
import type { SurfaceHIR } from "@/stillflow-final-compiler/00-core/hir.surface"

export type ExpressionIR =
  | { readonly kind: 'literal', readonly value: string | number | boolean | null | undefined }
  | { readonly kind: 'symbol-ref', readonly id: SymbolId }
  | { readonly kind: 'member', readonly object: ExpressionIR, readonly property: string | ExpressionIR, readonly computed: boolean, readonly optional?: boolean }
  | { readonly kind: 'call', readonly callee: ExpressionIR, readonly args: readonly ExpressionIR[] }
  | { readonly kind: 'binary', readonly operator: string, readonly left: ExpressionIR, readonly right: ExpressionIR }
  | { readonly kind: 'unary', readonly operator: string, readonly argument: ExpressionIR, readonly prefix: boolean }
  | { readonly kind: 'conditional', readonly test: ExpressionIR, readonly consequent: ExpressionIR, readonly alternate: ExpressionIR }
  | { readonly kind: 'array', readonly elements: readonly ExpressionIR[] }
  | { readonly kind: 'object', readonly props: Array<{ readonly key: string, readonly value: ExpressionIR }> }
  | { readonly kind: 'assign', readonly operator: string, readonly left: ExpressionIR, readonly right: ExpressionIR } // x += 10, x = 5
  | { readonly kind: 'update', readonly operator: '++' | '--', readonly argument: ExpressionIR, readonly prefix: boolean } // count++
  | { readonly kind: 'arrow-fn', readonly params: readonly SymbolId[], readonly body: ExpressionIR | readonly SurfaceHIR[], readonly captures: readonly SymbolId[] }
  | { readonly kind: 'jsx-expr', readonly body: readonly SurfaceHIR[] }
  | { readonly kind: 'reactive-expr', readonly self: SymbolId, readonly body: readonly SurfaceHIR[], readonly captures: readonly SymbolId[] }
  | { readonly kind: 'raw-js', readonly code: string, readonly deps: readonly SymbolId[] }
  | { readonly kind: 'new'; readonly callee: ExpressionIR; readonly args: readonly ExpressionIR[] }
