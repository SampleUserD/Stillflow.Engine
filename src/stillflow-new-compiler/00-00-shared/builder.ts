import type { types } from '@babel/core'
import { generate } from '@babel/core'

import type {
  DesugaringNode,
  CompilationTables,
  NodeId,
  RawExpressionNode,
} from '@/stillflow-new-compiler/00-00-shared'

import type {
  MountOp,
  PatchOp,
  ProgramModule,
  SubProgram,
  SubProgramLocal,
  ExprId,
  UnmountOp,
  LoweredHoisting
} from './types'

export interface RegisteredExpression {
  readonly id: number
  readonly ast: types.Expression
}

export class SubProgramBuilder {
  private readonly root_regs: number[] = []
  private readonly locals: SubProgramLocal[] = []
  private readonly hoisted: LoweredHoisting[] = []

  private readonly mount: MountOp[] = []
  private readonly patch: PatchOp[] = []
  private readonly unmount: UnmountOp[] = []

  private field_masks?: Readonly<Record<string, number>>
  private param_names?: readonly string[]
  private soa_meta?: Record<string, any>
  private next_reg = 0

  private target_id?: string

  constructor(
    public readonly id: number,
    public readonly kind: SubProgram['kind'],
    public readonly parent_id: number | null
  ) { }

  public set_param_names(names: readonly string[]): void {
    this.param_names = names
  }

  public alloc_reg(): number {
    return this.next_reg++
  }

  public add_hoisted(bindings: LoweredHoisting[]) {
    this.hoisted.push(...bindings)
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

  public set_soa_meta(meta: Readonly<Record<string, any>>): void {
    this.soa_meta = meta
  }

  public set_target_id(id: string): void {
    this.target_id = id
  }

  public emit_mount(op: MountOp): void {
    this.mount.push(op)
  }

  public emit_unmount(op: UnmountOp): void {
    this.unmount.push(op)
  }

  public emit_patch(op: PatchOp): void {
    this.patch.push(op)
  }

  public emit_guarded_patch(mask: number, ops: readonly PatchOp[]): void {
    if (ops.length === 0) return

    if (mask === 0) {
      this.patch.push(...ops)
      return
    }

    if (!this.try_merge_with_previous_guard(mask, ops)) {
      this.patch.push({ op: 'GUARD_DIRTY', mask, skip_count: ops.length }, ...ops)
    }
  }

  private try_merge_with_previous_guard(mask: number, ops: readonly PatchOp[]): boolean {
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
      soa_meta: this.soa_meta,
      target_id: this.target_id,
      param_names: this.param_names,
      id: this.id,
      kind: this.kind,
      hoisted: this.hoisted,
      parent_id: this.parent_id,
      register_count: this.next_reg,
      root_regs: this.root_regs,
      locals: this.locals,
      mount: this.mount,
      patch: this.patch,
      unmount: this.unmount,
      ...(this.field_masks ? { field_masks: this.field_masks } : {}),
    }
  }
}

export class ProgramBuilder {
  private readonly templates: string[] = []
  private readonly template_id_by_html = new Map<string, number>()
  private readonly expressions: { readonly id: ExprId, readonly code: string }[] = []
  private readonly expression_id_by_node = new Map<NodeId, ExprId>()
  private readonly subprograms: SubProgramBuilder[] = []
  private readonly recursive_sp_by_name = new Map<string, number>()

  constructor(
    public readonly tables: Pick<CompilationTables, 'verdicts'>,
    public readonly components: ReadonlyMap<string, DesugaringNode>
  ) { }

  public register_template(html: string): number {
    let id = this.template_id_by_html.get(html)
    if (id === undefined) {
      id = this.templates.length
      this.templates.push(html)
      this.template_id_by_html.set(html, id)
    }
    return id
  }

  public register_expression(node: RawExpressionNode): ExprId {
    let id = this.expression_id_by_node.get(node.id)
    if (id === undefined) {
      id = this.expressions.length
      const { code } = generate(node.expression, { concise: true })
      this.expressions.push({ id, code })
      this.expression_id_by_node.set(node.id, id)
    }
    return id
  }

  public register_raw_babel_expression(expr: types.Expression): ExprId {
    const id = this.expressions.length
    const { code } = generate(expr, { concise: true })
    this.expressions.push({ id, code })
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
      expressions: this.expressions,
      subprograms: this.subprograms.map((sp) => sp.snapshot()),
    }
  }
}