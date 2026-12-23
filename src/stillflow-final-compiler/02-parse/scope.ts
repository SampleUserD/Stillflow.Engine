import type { ModuleId, SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type {
  ReactiveOwner,
  SymbolInfo,
  SymbolKind,
  SymbolTable,
} from '@/stillflow-final-compiler/00-core/symbol-table'

export interface ScopeOptions {
  readonly parent?: LexicalScope | null
  readonly owner?: ReactiveOwner
  /**
   * true для скоупов, которые при Lambda Lifting превращаются в отдельные
   * верхнеуровневые функции (тела функций/компонентов, $(...), ветки <if>, тела <for>).
   */
  readonly is_boundary?: boolean
}

export class LexicalScope {
  private readonly _locals = new Map<string, SymbolId>()
  private readonly _captured = new Set<SymbolId>()

  public readonly parent: LexicalScope | null
  public readonly current_owner: ReactiveOwner
  public readonly is_boundary: boolean

  constructor(private readonly _table: SymbolTable, private readonly _module: ModuleId, options: ScopeOptions = {}) {
    this.parent = options.parent ?? null
    this.current_owner = options.owner ?? this.parent?.current_owner ?? { type: 'none' }
    this.is_boundary = options.is_boundary ?? false
  }

  /** Список всех внешних символов, захваченных этим скоупом (включая транзитные) */
  public get captured_symbols(): readonly SymbolId[] {
    return Array.from(this._captured)
  }

  /** Регистрирует новый символ в SymbolTable и привязывает имя в текущем скоупе (shadowing) */
  public declare(
    name: string,
    kind: SymbolKind,
    extra?: {
      readonly owner?: ReactiveOwner
      readonly initializer?: ExpressionIR
      readonly functional?: SymbolInfo['functional']
    }
  ): SymbolId {
    const id = this._table.declare({
      module: this._module,
      name,
      kind,
      owner: extra?.owner ?? this.current_owner,
      initializer: extra?.initializer,
      functional: extra?.functional,
    })

    this._locals.set(name, id)

    return id
  }

  /** Привязывает уже существующий SymbolId (например, импорт из другого модуля или hoisted-функцию) */
  public bind(name: string, id: SymbolId): void {
    this._locals.set(name, id)
  }

  /**
   * Разрешает имя в SymbolId, поднимаясь вверх по цепочке скоупов.
   * Если символ найден выше границы (is_boundary) и не является глобальным/модульным,
   * автоматически записывает его в _captured всех пересечённых границ (транзитный захват).
   */
  public resolve(name: string): SymbolId {
    const local = this._locals.get(name)

    if (local !== undefined) {
      return local
    }

    if (this.parent !== null) {
      const resolved_id = this.parent.resolve(name)

      if (this.is_boundary && this.should_capture(resolved_id)) {
        this._captured.add(resolved_id)
      }

      return resolved_id
    }

    // Не найдено ни в одном скоупе до корня модуля -> внешний глобальный символ (console, Math...)
    return this.declare(name, 'external', { owner: { type: 'none' } })
  }

  /**
   * Полезно для блочных скоупов ({ ... }) внутри функции:
   * поднимает захваты дочернего обычного блока в ближайший граничный скоуп.
   */
  public absorb_captures_from(child_scope: LexicalScope): void {
    if (!this.is_boundary) {
      this.parent?.absorb_captures_from(child_scope)
      return
    }

    for (const id of child_scope._captured) {
      if (!this.has_local_symbol(id) && this.should_capture(id)) {
        this._captured.add(id)
      }
    }
  }

  public child(options: Omit<ScopeOptions, 'parent'> = {}): LexicalScope {
    return new LexicalScope(this._table, this._module, {
      ...options,
      parent: this,
    })
  }

  private has_local_symbol(id: SymbolId): boolean {
    for (const local_id of this._locals.values()) {
      if (local_id === id) {
        return true
      }
    }

    return false
  }

  private should_capture(id: SymbolId): boolean {
    const info = this._table.get(id)
    const should_not_capture = info.kind === 'external' || info.kind === 'module' || info.kind == 'function'

    return should_not_capture === false
  }
}
