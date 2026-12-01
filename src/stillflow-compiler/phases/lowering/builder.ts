import type { CollectSummary } from '@/stillflow-compiler/phases/collect'
import type {
  BlueprintId,
  BlueprintNode,
  ExprId,
  MountOp,
  PatchOp,
  ProgramModule,
  RegId,
  SubProgram,
  SubProgramId,
} from '@/stillflow-compiler/program'

export class ProgramBuilder {
  private readonly blueprints: Array<{ id: BlueprintId, root: BlueprintNode }> = []
  private readonly expressions: Array<{ id: ExprId, code: string }>
  private readonly expr_to_id = new Map<string, ExprId>()
  private readonly expr_to_dirty = new Map<string, { bit: number, mask: number }>()
  private readonly subprograms: SubProgram[] = []

  constructor(summary: CollectSummary) {
    this.expressions = [...summary.expressions]

    for (const e of summary.expressions) {
      this.expr_to_id.set(e.code, e.id)
    }

    for (const d of summary.dirty_checks) {
      this.expr_to_dirty.set(d.code, { bit: d.bit, mask: d.mask })
    }
  }

  public add_blueprint(root: BlueprintNode): BlueprintId {
    const id = this.blueprints.length

    this.blueprints.push({ id, root })

    return id
  }

  public get_expr_id(code: string): ExprId {
    const existing = this.expr_to_id.get(code)

    if (existing !== undefined) {
      return existing
    }

    const id = this.expressions.length
    this.expressions.push({ id, code })
    this.expr_to_id.set(code, id)

    return id
  }

  public get_dirty(code: string): { bit: number, mask: number } {
    return this.expr_to_dirty.get(code) ?? { bit: -1, mask: 0 }
  }

  public create_subprogram(
    kind: SubProgram['kind'],
    parent_id: SubProgramId | null
  ): SubProgramBuilder {
    const id = this.subprograms.length
    const sp = new SubProgramBuilder(this, id, parent_id, kind)
    this.subprograms.push(sp.snapshot())
    return sp
  }

  public finalize_subprogram(sp: SubProgramBuilder): void {
    this.subprograms[sp.id] = sp.snapshot()
  }

  public build(entry: SubProgramId = 0): ProgramModule {
    return {
      version: 1,
      entry,
      blueprints: this.blueprints,
      expressions: this.expressions,
      subprograms: this.subprograms,
    }
  }
}

export class SubProgramBuilder {
  private reg_seq = 0
  private readonly root_regs: RegId[] = []
  private readonly locals: Array<{ var_name: string, init_expr_id: ExprId }> = []
  private readonly mount_ops: MountOp[] = []
  /** Группируем патчи по битовой маске для слияния соседних GUARD_DIRTY */
  private readonly patch_groups: Array<{ mask: number, ops: PatchOp[] }> = []

  constructor(
    public readonly prog: ProgramBuilder,
    public readonly id: SubProgramId,
    public readonly parent_id: SubProgramId | null,
    public readonly kind: SubProgram['kind']
  ) { }

  public alloc_reg(): RegId {
    return this.reg_seq++
  }

  public add_root_reg(reg: RegId): void {
    this.root_regs.push(reg)
  }

  public add_local(name: string, init_code: string): void {
    this.locals.push({
      var_name: `__local_${name}`,
      init_expr_id: this.prog.get_expr_id(init_code),
    })
  }

  public emit_mount(op: MountOp): void {
    this.mount_ops.push(op)
  }

  public emit_patch(mask: number, op: PatchOp): void {
    if (mask === 0) {
      this.patch_groups.push({ mask: 0, ops: [op] })
      return
    }

    const last = this.patch_groups[this.patch_groups.length - 1]
    // Сливаем соседние патчи с одинаковой битовой маской под один GUARD_DIRTY
    if (last && last.mask === mask) {
      last.ops.push(op)
    } else {
      this.patch_groups.push({ mask, ops: [op] })
    }
  }

  public snapshot(): SubProgram {
    const flat_patch: PatchOp[] = []

    for (const grp of this.patch_groups) {
      if (grp.mask !== 0) {
        flat_patch.push({ op: 'GUARD_DIRTY', mask: grp.mask, skip_count: grp.ops.length })
      }

      flat_patch.push(...grp.ops)
    }

    return {
      id: this.id,
      parent_id: this.parent_id,
      kind: this.kind,
      register_count: this.reg_seq,
      root_regs: [...this.root_regs],
      locals: [...this.locals],
      mount: [...this.mount_ops],
      patch: flat_patch,
    }
  }
}
