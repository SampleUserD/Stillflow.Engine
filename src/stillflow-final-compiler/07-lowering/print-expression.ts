import type { SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { CoreBlock } from '@/stillflow-final-compiler/00-core/hir.core'
import type { SymbolTable } from '@/stillflow-final-compiler/00-core/symbol-table'
import type { SubProgramId } from '@/stillflow-final-compiler/00-core/lir.types'

export interface ExprPrintContext {
  readonly symbols: SymbolTable
  readonly local_symbols: ReadonlySet<SymbolId>
  readonly captured_out: Set<SymbolId>
  // Коллбэк на случай, если внутри выражения встретился $(...) -> компилирует его в отдельную SubProgram
  readonly compile_reactive_expr?: (self: SymbolId, body_block: CoreBlock, captures: readonly SymbolId[]) => SubProgramId
}

export function print_expression(expr: ExpressionIR, ctx: ExprPrintContext): string {
  const track = (id: SymbolId): string => {
    const info = ctx.symbols.get(id)
    const is_local_fn_var = info.kind === 'module' && info.owner.type === 'local'
    const is_local_fn = info.kind === 'function' && info.owner.type === 'local'

    if (!ctx.local_symbols.has(id) && (is_local_fn_var || is_local_fn || (info.kind !== 'external' && info.kind !== 'module' && info.kind !== 'function'))) {
      ctx.captured_out.add(id)
    }

    return is_local_fn_var && !ctx.local_symbols.has(id)
      ? `${ctx.symbols.mangle(id)}()`
      : ctx.symbols.mangle(id)
  }

  switch (expr.kind) {
    case 'literal':
      return expr.value === undefined ? 'undefined' : JSON.stringify(expr.value)

    case 'symbol-ref':
      return track(expr.id)

    case 'member': {
      const obj = print_expression(expr.object, ctx)
      const opt = expr.optional ? '?.' : ''

      if (!expr.computed && typeof expr.property === 'string') {
        return `${obj}${opt || '.'}${expr.property}`
      }

      const prop = typeof expr.property === 'string'
        ? JSON.stringify(expr.property)
        : print_expression(expr.property, ctx)
      return `${obj}${opt}[${prop}]`
    }

    case 'call': {
      const callee = print_expression(expr.callee, ctx)
      const args = expr.args.map((a) => print_expression(a, ctx)).join(', ')

      return `${callee}(${args})`
    }

    case 'new': {
      const callee = print_expression(expr.callee, ctx)
      const args = expr.args.map((a) => print_expression(a, ctx)).join(', ')

      return `new ${callee}(${args})`
    }

    case 'binary':
    case 'assign':
      return `(${print_expression(expr.left, ctx)} ${expr.operator} ${print_expression(expr.right, ctx)})`

    case 'unary':
      return expr.prefix
        ? `${expr.operator}${print_expression(expr.argument, ctx)}`
        : `${print_expression(expr.argument, ctx)}${expr.operator}`

    case 'update':
      return expr.prefix
        ? `${expr.operator}${print_expression(expr.argument, ctx)}`
        : `${print_expression(expr.argument, ctx)}${expr.operator}`

    case 'conditional':
      return `(${print_expression(expr.test, ctx)} ? ${print_expression(expr.consequent, ctx)} : ${print_expression(expr.alternate, ctx)})`

    case 'array':
      return `[${expr.elements.map((e) => print_expression(e, ctx)).join(', ')}]`

    case 'object': {
      const entries = expr.props.map((p) => `${JSON.stringify(p.key)}: ${print_expression(p.value, ctx)}`)

      return `{ ${entries.join(', ')} }`
    }

    case 'arrow-fn': {
      const inner_locals = new Set(ctx.local_symbols)

      for (const p of expr.params) {
        inner_locals.add(p)
      }

      const inner_ctx: ExprPrintContext = { ...ctx, local_symbols: inner_locals }
      const params = expr.params.map((p) => ctx.symbols.mangle(p)).join(', ')

      if (!Array.isArray(expr.body)) {
        return `(${params}) => ${print_expression(expr.body as ExpressionIR, inner_ctx)}`
      }

      return `(${params}) => {}`
    }

    case 'raw-js': {
      for (const dep of expr.deps) {
        track(dep)
      }

      return expr.code
    }

    case 'jsx-expr':
    case 'reactive-expr':
      // Обрабатываются на уровне Lowering до печати выражения
      return 'undefined'
  }
}
