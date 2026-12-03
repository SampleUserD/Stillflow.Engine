import type { CollectSummary } from '@/stillflow-compiler/phases/new.collect/types'
import type {
  MountOp,
  PatchOp,
  ProgramModule,
  SubProgram,
  SubProgramLocal,
} from '@/stillflow-compiler/program'

export class SubProgramBuilder {
  private readonly root_regs: number[] = []

  private readonly locals: SubProgramLocal[] = []
  private readonly mount: MountOp[] = []
  private readonly patch: PatchOp[] = []

  private field_masks?: Readonly<Record<string, number>>
  private param_names?: readonly string[];

  private next_reg = 0

  constructor(public readonly id: number, public readonly kind: SubProgram['kind'], public readonly parent_id: number | null) { }

  public set_param_names(name: readonly string[]): void {
    this.param_names = name
  }

  public alloc_reg(): number {
    return this.next_reg++
  }

  public add_root_reg(reg: number): void {
    this.root_regs.push(reg)
  }

  public add_local(name: string, expr_id: number, mask: number): void {
    this.locals.push({ name, expr_id, mask })
  }

  public set_field_masks(masks: Readonly<Record<string, number>>): void {
    this.field_masks = masks
  }

  public emit_mount(op: MountOp): void {
    this.mount.push(op)
  }

  public emit_patch(op: PatchOp): void {
    this.patch.push(op)
  }

  /**
   * Эмитит GUARD_DIRTY + список операций патча.
   * Автоматически объединяет последовательные блоки с одинаковой битовой маской.
   */
  public emit_guarded_patch(mask: number, ops: readonly PatchOp[]): void {
    if (ops.length === 0) return

    // Если маска равна 0 (статическое выражение) — выполняем безусловно или пропускаем
    if (mask === 0) {
      this.patch.push(...ops)
      return
    }

    // Проверяем, не заканчивается ли текущий буфер patch на GUARD_DIRTY с той же маской
    const merged = this.try_merge_with_previous_guard(mask, ops)
    if (!merged) {
      this.patch.push({ op: 'GUARD_DIRTY', mask, skip_count: ops.length }, ...ops)
    }
  }

  private try_merge_with_previous_guard(mask: number, ops: readonly PatchOp[]): boolean {
    // Ищем последний GUARD_DIRTY, чей диапазон skip_count заканчивается ровно в конце this.patch
    for (let i = this.patch.length - 1; i >= 0; i--) {
      const candidate = this.patch[i]
      if (candidate.op === 'GUARD_DIRTY') {
        const block_end = i + candidate.skip_count
        if (block_end === this.patch.length - 1 && candidate.mask === mask) {
          this.patch[i] = {
            op: 'GUARD_DIRTY',
            mask,
            skip_count: candidate.skip_count + ops.length,
          }
          this.patch.push(...ops)
          return true
        }
        return false
      }
    }
    return false
  }

  public snapshot(): SubProgram {
    return {
      param_names: this.param_names,
      id: this.id,
      kind: this.kind,
      parent_id: this.parent_id,
      register_count: this.next_reg,
      root_regs: this.root_regs,
      locals: this.locals,
      mount: this.mount,
      patch: this.patch,
      ...(this.field_masks ? { field_masks: this.field_masks } : {}),
    }
  }
}

export class ProgramBuilder {
  private readonly templates: string[] = []
  private readonly template_id_by_html = new Map<string, number>()
  private readonly subprograms: SubProgramBuilder[] = []

  private next_for: number = 1

  private readonly recursive_sp_by_name = new Map<string, number>();

  constructor(public readonly summary: CollectSummary) { }

  public register_template(html: string): number {
    let id = this.template_id_by_html.get(html)
    if (id === undefined) {
      id = this.templates.length
      this.templates.push(html)
      this.template_id_by_html.set(html, id)
    }

    return id
  }

  public has_recursive_sp(name: string): boolean {
    return this.recursive_sp_by_name.has(name)
  }

  public register_recursive_sp(name: string, sp_id: number): void {
    this.recursive_sp_by_name.set(name, sp_id)
  }

  public get_recursive_sp(name: string): number | undefined {
    return this.recursive_sp_by_name.get(name)
  }

  public next_for_id(): number {
    return this.next_for++
  }

  public create_subprogram(kind: SubProgram['kind'], parent_id: number | null): SubProgramBuilder {
    const subprogram = new SubProgramBuilder(this.subprograms.length, kind, parent_id)

    this.subprograms.push(subprogram)

    return subprogram
  }

  public build(entry_program_id: number): ProgramModule {
    return {
      version: 1,
      entry: entry_program_id,
      templates: this.templates,
      expressions: this.summary.expressions,
      subprograms: this.subprograms.map((sp) => sp.snapshot()),
    }
  }
}
