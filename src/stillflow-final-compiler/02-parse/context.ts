import type { types } from '@babel/core'
import type { IdGenerator, ModuleId, NodeId, SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { SymbolTable } from '@/stillflow-final-compiler/00-core/symbol-table'
import type { LexicalScope } from './scope'

export interface ParseContext {
  readonly module_id: ModuleId
  readonly symbols: SymbolTable
  readonly node_ids: IdGenerator
  // Контексты текущей области реактивности (обновляются при входе в $(...))
  readonly root_ctx_sym: SymbolId
  readonly self_ctx_sym: SymbolId | null

  alloc_node_id(): NodeId
  lower_expression(node: types.Expression, scope: LexicalScope): ExpressionIR | Error
  lower_jsx_element(node: types.JSXElement | types.JSXFragment, scope: LexicalScope): SurfaceHIR[] | Error
}
