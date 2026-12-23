import { IdGenerator } from '@/stillflow-final-compiler/00-core/ids'
import type {
  ExprId,
  LoweredHoisting,
  MountOp,
  PatchOp,
  RegId,
  SubProgram,
  SubProgramId,
  SubProgramKind,
  SubProgramLocal,
  TemplateId,
  ProgramModule,
  UnmountOp,
} from '@/stillflow-final-compiler/00-core/lir.types'
import type { NodeId, SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { SymbolTable } from '@/stillflow-final-compiler/00-core/symbol-table'

export class SubProgramBuilder {
  private readonly _regs = new IdGenerator()
  private _reg_count = 0

  private readonly _root_regs: RegId[] = []
  private readonly _hoisted: LoweredHoisting[] = []
  private readonly _locals: SubProgramLocal[] = []
  private readonly _mount: MountOp[] = []
  private readonly _patch: PatchOp[] = []
  private readonly _unmount: UnmountOp[] = []

  private _needs_before = false
  private _target_id?: string
  private _soa_meta?: Readonly<Record<string, unknown>>

  private _own_params: readonly string[] = []
  private _captured_params: readonly string[] = []
  private _captured_symbols: readonly SymbolId[] = []

  constructor(
    public readonly id: SubProgramId,
    public readonly kind: SubProgramKind,
    public readonly parent_id: SubProgramId | null
  ) { }

  public alloc_reg(): RegId {
    this._reg_count++
    return this._regs.allocate<RegId>()
  }

  public add_root_reg(reg: RegId): void {
    this._root_regs.push(reg)
  }

  public set_own_params(names: readonly string[]): void {
    this._own_params = names
  }

  public set_captured_params(ids: readonly SymbolId[], symbols: SymbolTable): void {
    this._captured_symbols = ids
    this._captured_params = ids.map((id) => symbols.mangle(id))
  }

  public set_needs_before(value: boolean): void {
    this._needs_before = value
  }

  public set_target_id(id: string): void {
    this._target_id = id
  }

  public set_soa_meta(meta: Readonly<Record<string, unknown>>): void {
    this._soa_meta = meta
  }

  public add_hoisted(name: string, initializer: ExprId): void {
    this._hoisted.push({ name, initializer })
  }

  public add_local(name: string, expr_id: ExprId, mask: number): void {
    this._locals.push({ name, expr_id, mask })
  }

  public emit_mount(op: MountOp): void {
    this._mount.push(op)
  }

  public emit_patch(op: PatchOp): void {
    this._patch.push(op)
  }

  public emit_guarded_patch(mask: number, ops: readonly PatchOp[]): void {
    if (ops.length === 0) {
      return
    }

    this._patch.push({ op: 'GUARD_DIRTY', mask, skip_count: ops.length })
    this._patch.push(...ops)
  }

  public emit_unmount(op: UnmountOp): void {
    this._unmount.push(op)
  }

  public build(): SubProgram {
    return {
      id: this.id,
      kind: this.kind,
      parent_id: this.parent_id,
      target_id: this._target_id,
      own_params: this._own_params,
      captured_params: this._captured_params,
      captured_symbols: this._captured_symbols,
      needs_before: this._needs_before,
      register_count: this._reg_count,
      root_regs: this._root_regs,
      hoisted: this._hoisted,
      locals: this._locals,
      mount: this._mount,
      patch: this._patch,
      unmount: this._unmount,
      soa_meta: this._soa_meta,
    }
  }
}

export class ProgramBuilder {
  private readonly _sp_ids = new IdGenerator()
  private readonly _expr_ids = new IdGenerator()
  private readonly _tpl_ids = new IdGenerator()

  private readonly _subprograms = new Map<SubProgramId, SubProgramBuilder>()
  private readonly _templates: string[] = []
  private readonly _template_index = new Map<string, TemplateId>()
  private readonly _expressions: Array<{ readonly id: ExprId; readonly code: string }> = []
  private readonly _expr_index = new Map<string, ExprId>()

  private _local_scope_sps: Map<NodeId, { readonly sp_id: SubProgramId; readonly self: SymbolId }> = new Map()

  public create_subprogram(kind: SubProgramKind, parent_id: SubProgramId | null): SubProgramBuilder {
    const id = this._sp_ids.allocate<SubProgramId>()
    const builder = new SubProgramBuilder(id, kind, parent_id)
    this._subprograms.set(id, builder)

    return builder
  }

  public register_template(html: string): TemplateId {
    const existing = this._template_index.get(html)

    if (existing !== undefined) {
      return existing
    }

    const id = this._tpl_ids.allocate<TemplateId>()
    this._templates.push(html)
    this._template_index.set(html, id)

    return id
  }

  public register_expression(code: string): ExprId {
    const existing = this._expr_index.get(code)

    if (existing !== undefined) {
      return existing
    }

    const id = this._expr_ids.allocate<ExprId>()
    this._expressions.push({ id, code })
    this._expr_index.set(code, id)

    return id
  }

  public set_local_scope_sps(scopes: Map<NodeId, { readonly sp_id: SubProgramId; readonly self: SymbolId }>): void {
    this._local_scope_sps = scopes
  }

  public build(entry: SubProgramId): ProgramModule {
    const subprograms: SubProgram[] = []

    for (const sp of this._subprograms.values()) {
      subprograms.push(sp.build())
    }

    return {
      version: 1,
      entry,
      local_scope_sps: this._local_scope_sps,
      templates: this._templates,
      expressions: this._expressions,
      subprograms,
    }
  }
}
