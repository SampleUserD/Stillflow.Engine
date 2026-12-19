import { template, types } from '@babel/core'
import { Target } from '@/stillflow-new-compiler/vm-abstracts'
import {
  DesugaringNode,
  HIRNode,
  NodeIdGenerator,
  Phase04Context,
  SemanticScope,
  Step,
  choice,
  iterate,
} from '@/stillflow-new-compiler/00-00-shared'
import {
  MountOp,
  PatchOp,
  ProgramModule,
  RegId,
  SubProgram,
  UnmountOp,
} from '@/stillflow-new-compiler/00-00-shared/types'
import { CodeEmitter } from '@/stillflow-new-compiler/00-00-shared/dsl'
import { convert } from '@/stillflow-new-compiler/01-00-conversion'
import { process_semantics } from '@/stillflow-new-compiler/02-00-semantics'
import { analyze } from '@/stillflow-new-compiler/02-01-analysis'
import { desugar } from '@/stillflow-new-compiler/03-00-desugaring'
import { inline_components } from '@/stillflow-new-compiler/03-01-inlining'
import { hoist_pure_closures } from '@/stillflow-new-compiler/03-02-hoisting'
import { LoweringContext, LoweringPlugin } from '@/stillflow-new-compiler/04-00-lowering/core'
import { ProgramBuilder } from './builder'
import { run_post_analysis } from '@/stillflow-new-compiler/03-03-post-analysis'

export interface CodegenStepCtx {
  readonly mod: ProgramModule
  readonly uid: number
  readonly sp: SubProgram
  readonly emitter: CodeEmitter
  readonly sp_by_id: ReadonlyMap<number, SubProgram>
  readonly expr: (id: number) => string
  readonly helper: (name: string) => string
  readonly emit_mount_list: (ops: readonly MountOp[], ctx: CodegenStepCtx) => void
  readonly emit_patch_ops: (ops: readonly PatchOp[], ctx: CodegenStepCtx) => void
  readonly emit_unmount_list: (ops: readonly UnmountOp[], ctx: CodegenStepCtx) => void
  readonly emit_subprogram: (sp: SubProgram, ctx: Omit<CodegenStepCtx, 'sp'>, is_entry: boolean) => void
}

export interface CodegenPlugin {
  readonly name: string
  readonly mount?: readonly Step<MountOp, boolean, CodegenStepCtx>[]
  readonly patch?: readonly Step<PatchOp, boolean, CodegenStepCtx>[]
  readonly unmount?: readonly Step<UnmountOp, boolean, CodegenStepCtx>[]
  readonly subprogram?: (sp: SubProgram, ctx: Omit<CodegenStepCtx, 'sp'>, is_entry: boolean) => boolean
  readonly emit_header?: (mod: ProgramModule, uid: number, emitter: CodeEmitter) => void
}

export interface TargetConfig {
  readonly name: string
  readonly runtime_pkg?: string
  readonly lowering: readonly LoweringPlugin[]
  readonly codegen: readonly CodegenPlugin[]
}

export interface CodegenOutput {
  readonly templates_init: string
  readonly body: string
  readonly used_helpers: ReadonlySet<string>
}

interface CompiledCodegen {
  readonly mount_list: Step<readonly MountOp[], boolean[], CodegenStepCtx>
  readonly patch_step: Step<PatchOp, boolean, CodegenStepCtx>
  readonly unmount_list: Step<readonly UnmountOp[], boolean[], CodegenStepCtx>
  readonly custom_subprograms: readonly ((sp: SubProgram, ctx: Omit<CodegenStepCtx, 'sp'>, is_entry: boolean) => boolean)[]
  readonly headers: readonly ((mod: ProgramModule, uid: number, emitter: CodeEmitter) => void)[]
}

interface CompiledLowering {
  readonly lower_single: Step<DesugaringNode, RegId | null, LoweringContext>
  readonly lower_many: Step<readonly DesugaringNode[], (RegId | null)[], LoweringContext>
}

export const reg = (id: RegId): string => `_r${id}`
export const tpl_var = (uid: number, id: number): string => `__tpl_${uid}_${id}`
export const sp_fn = (uid: number, id: number): string => `__sp_${uid}_${id}`

const TARGET_CONFIGS = new WeakMap<Target, TargetConfig>()
const LOWERING_CACHE = new WeakMap<TargetConfig, CompiledLowering>()
const CODEGEN_CACHE = new WeakMap<TargetConfig, CompiledCodegen>()

function combine_steps<Op, Ctx>(steps: readonly Step<Op, boolean, Ctx>[]): Step<Op, boolean, Ctx> {
  if (steps.length === 0) return () => null
  return steps.slice(1).reduce((acc, step) => choice(acc, step), steps[0])
}

function get_compiled_lowering(config: TargetConfig): CompiledLowering {
  let cached = LOWERING_CACHE.get(config)
  if (cached) return cached

  const sorted_rules = config.lowering
    .flatMap((p) => p.rules)
    .sort((a, b) => b.priority - a.priority)

  if (sorted_rules.length === 0) {
    throw new Error(`[Lowering] Target "${config.name}" must provide at least one rule`)
  }

  const lower_single = sorted_rules
    .slice(1)
    .reduce<Step<DesugaringNode, RegId | null, LoweringContext>>(
      (acc, rule) => choice(acc, rule.step),
      sorted_rules[0].step
    )

  cached = {
    lower_single,
    lower_many: iterate(lower_single),
  }

  LOWERING_CACHE.set(config, cached)

  return cached
}

function get_compiled_codegen(config: TargetConfig): CompiledCodegen {
  let cached = CODEGEN_CACHE.get(config)

  if (cached) {
    return cached
  }

  const mount_step = combine_steps(config.codegen.flatMap((p) => p.mount ?? []))
  const patch_step = combine_steps(config.codegen.flatMap((p) => p.patch ?? []))
  const unmount_step = combine_steps(config.codegen.flatMap((p) => p.unmount ?? []))

  cached = {
    mount_list: iterate(mount_step),
    patch_step,
    unmount_list: iterate(unmount_step),
    custom_subprograms: config.codegen.flatMap((p) => (p.subprogram ? [p.subprogram] : [])),
    headers: config.codegen.flatMap((p) => (p.emit_header ? [p.emit_header] : [])),
  }

  CODEGEN_CACHE.set(config, cached)
  return cached
}

let next_module_uid = 1

export function define_target(config: TargetConfig): Target {
  const runtime_pkg = config.runtime_pkg ?? '@stillflow/engine'

  const target_instance: Target = {
    main(node, environment) {
      const ids = new NodeIdGenerator()
      const entry_name = 'root'
      const registered_targets = environment.targets

      const { node: converted, context: base } = convert(node, ids, {
        helpers: environment.helpers,
        lexical_scope: environment.scope,
      })

      const semanticed = process_semantics(base, converted as HIRNode, SemanticScope.root().enter_component(entry_name, []))
      semanticed.components.set(entry_name, converted as HIRNode)

      for (const [name, comp_hir] of base.components) {
        semanticed.components.set(name, comp_hir)

        const comp_def = base.component_defs.get(name) ?? environment.components.get(name)
        const params = comp_def?.parameters || { ids: [], defaults: {} }

        semanticed.visit_single(comp_hir, {
          ...semanticed,
          active_lexical_scope: base.component_scopes.get(name) ?? semanticed.active_lexical_scope,
          scope: SemanticScope.root().enter_component(name, params.ids),
        })
      }

      const analyzed = analyze(semanticed, entry_name)
      const desugared = desugar(analyzed, converted as HIRNode)
      const desugar_single = (n: HIRNode) => desugar(analyzed, n).node

      const inlined_root = inline_components(desugared.node, desugared.context, {
        desugar_single,
        compile: environment.compile,
        filename: environment.filename
      })
      const hoisted_root = hoist_pure_closures(inlined_root, desugared.context)
      const post_analyzed = run_post_analysis([hoisted_root], { ...desugared.context, soa_masks: new Map(), patched_roots: environment.patched_roots, filename: environment.filename })

      // 1. Lowering с поддержкой переключения на другой таргет через <target id="...">
      const program = new ProgramBuilder(desugared.context, desugared.context.desugared_components)
      const entry = program.create_subprogram('root', null)
      const root_lower = get_compiled_lowering(config)

      const get_target_lower = (target_id: string): CompiledLowering => {
        const target_obj = registered_targets[target_id]
        const target_cfg = target_obj ? TARGET_CONFIGS.get(target_obj) : undefined

        if (!target_cfg) {
          throw new Error(`[Lowering] Target "${target_id}" is not registered in plugin options`)
        }

        return get_compiled_lowering(target_cfg)
      }

      const lower_ctx: LoweringContext = {
        ...desugared.context,
        desugar_single,
        program,
        subprogram: entry,
        parent_reg: null,
        targets: registered_targets,
        soa_masks: post_analyzed.soa_masks,
        get_target_lower,
        lower_single: root_lower.lower_single,
        lower_many: root_lower.lower_many,
        patched_roots: environment.patched_roots,
        filename: environment.filename
      }

      root_lower.lower_single(hoisted_root, lower_ctx)
      const lowered = program.build(entry.id)

      // 2. Codegen с динамическим переключением плагинов при встрече subprogram.target_id
      const uid = next_module_uid++
      const used_helpers = new Set<string>()
      const sp_by_id = new Map<number, SubProgram>()
      const expr_by_id = new Map<number, string>()

      for (const sp of lowered.subprograms) {
        sp_by_id.set(sp.id, sp)
      }

      for (const e of lowered.expressions) {
        expr_by_id.set(e.id, e.code)
      }

      const entry_sp = sp_by_id.get(lowered.entry)

      if (!entry_sp) {
        throw new Error(`[Codegen] Entry subprogram ${lowered.entry} not found`)
      }

      const used_configs = new Set<TargetConfig>([config])

      for (const sp of lowered.subprograms) {
        if (sp.target_id) {
          const t_obj = registered_targets[sp.target_id]
          const t_cfg = t_obj ? TARGET_CONFIGS.get(t_obj) : undefined

          if (!t_cfg) {
            throw new Error(`[Codegen] Target "${sp.target_id}" is not registered in plugin options`)
          }

          used_configs.add(t_cfg)
        }
      }

      const header_emitter = new CodeEmitter()

      for (const cfg of used_configs) {
        for (const emit_header of get_compiled_codegen(cfg).headers) {
          emit_header(lowered, uid, header_emitter)
        }
      }

      const emit_with_codegen = (active_cg: CompiledCodegen) => {
        const emit_patch_ops = (ops: readonly PatchOp[], ctx: CodegenStepCtx): void => {
          let i = 0
          while (i < ops.length) {
            const current = ops[i]
            if (current.op === 'GUARD_DIRTY') {
              const inner_ops = ops.slice(i + 1, i + 1 + current.skip_count)
              const inner_emitter = new CodeEmitter()

              emit_patch_ops(inner_ops, { ...ctx, emitter: inner_emitter })

              if (!inner_emitter.isEmpty) {
                ctx.emitter.guarded_if('_dirty', current.mask, (branch) => {
                  branch.embed(inner_emitter)
                })
              }

              i += 1 + current.skip_count
            } else {
              active_cg.patch_step(current, ctx)
              i += 1
            }
          }
        }

        const emit_subprogram = (sp: SubProgram, ctx: Omit<CodegenStepCtx, 'sp'>, is_entry: boolean): void => {
          if (sp.target_id) {
            const next_cfg = TARGET_CONFIGS.get(registered_targets[sp.target_id]!)!
            const next_cg = get_compiled_codegen(next_cfg)
            const next_handlers = emit_with_codegen(next_cg)
            const switched_ctx: Omit<CodegenStepCtx, 'sp'> = {
              ...ctx,
              emit_mount_list: next_handlers.emit_mount_list,
              emit_patch_ops: next_handlers.emit_patch_ops,
              emit_unmount_list: next_handlers.emit_unmount_list,
              emit_subprogram: next_handlers.emit_subprogram,
            }

            next_handlers.run_subprogram(sp, switched_ctx, is_entry)

            return
          }

          run_subprogram(sp, ctx, is_entry)
        }

        const run_subprogram = (sp: SubProgram, ctx: Omit<CodegenStepCtx, 'sp'>, is_entry: boolean): void => {
          for (const handler of active_cg.custom_subprograms) {
            if (handler(sp, ctx, is_entry)) return
          }

          const step_ctx: CodegenStepCtx = { ...ctx, sp }
          const params_list = sp.param_names || []
          const has_params = params_list.length > 0

          const emit_body = (body: CodeEmitter) => {
            const body_ctx: CodegenStepCtx = { ...step_ctx, emitter: body }

            if (is_entry) {
              body.declaration('let', [['$self']])
            }

            for (const hoisted of sp.hoisted) {
              body.declaration('const', [[hoisted.name, ctx.expr(hoisted.initializer)]])
            }

            for (const child of ctx.mod.subprograms) {
              if (child.parent_id === sp.id) {
                emit_subprogram(child, { ...ctx, emitter: body }, false)
              }
            }

            for (const loc of sp.locals) {
              body.declaration('let', [[loc.name, ctx.expr(loc.expr_id)]])
            }

            active_cg.mount_list(sp.mount, body_ctx)

            const next_params = params_list.map((p) => `__next_${p} = ${p}`)
            const update_params = has_params ? ['_dirty = -1', ...next_params] : ['_dirty = -1']

            const unmount_emitter = new CodeEmitter()
            active_cg.unmount_list([...(sp.unmount ?? [])].reverse(), { ...step_ctx, emitter: unmount_emitter })
            const has_unmount = !unmount_emitter.isEmpty

            const emit_update_body = (upd: CodeEmitter) => {
              if (has_params) {
                for (const p of params_list) {
                  upd.line(`${p} = __next_${p};`)
                }
              }

              for (const loc of sp.locals) {
                upd.guarded_if('_dirty', loc.mask, (branch) => {
                  branch.line(`${loc.name} = ${ctx.expr(loc.expr_id)};`)
                })
              }

              emit_patch_ops(sp.patch, { ...step_ctx, emitter: upd })
            }

            if (is_entry || has_unmount) {
              body.block(`const _update = (${update_params.join(', ')}) =>`, emit_update_body, ';')

              if (is_entry) {
                body.line('$self = _update;')

                if (environment.is_root) {
                  body.line('$root = _update;')
                }
              }

              if (has_unmount) {
                body.block('_update.unmount = () =>', (u) => u.embed(unmount_emitter), ';')
              }

              body.line('return _update;')
            } else {
              body.block(`return (${update_params.join(', ')}) =>`, emit_update_body, ';')
            }
          }

          if (is_entry) {
            ctx.emitter.indented(emit_body)
          } else {
            const extra_params = has_params ? `, ${params_list.join(', ')}` : String()
            ctx.emitter.block(`const ${sp_fn(ctx.uid, sp.id)} = ($parent, $before = null${extra_params}) =>`, emit_body, ';')
          }
        }

        return {
          emit_mount_list: (ops: readonly MountOp[], ctx: CodegenStepCtx) => {
            active_cg.mount_list(ops, ctx)
          },
          emit_patch_ops,
          emit_unmount_list: (ops: readonly UnmountOp[], ctx: CodegenStepCtx) => {
            active_cg.unmount_list(ops, ctx)
          },
          emit_subprogram,
          run_subprogram,
        }
      }

      const root_handlers = emit_with_codegen(get_compiled_codegen(config))
      const body_emitter = new CodeEmitter()

      const base_ctx: Omit<CodegenStepCtx, 'sp'> = {
        mod: lowered,
        uid,
        emitter: body_emitter,
        sp_by_id,
        expr: (id) => expr_by_id.get(id) ?? 'undefined',
        helper: (name) => {
          used_helpers.add(name)
          return name
        },
        emit_mount_list: root_handlers.emit_mount_list,
        emit_patch_ops: root_handlers.emit_patch_ops,
        emit_unmount_list: root_handlers.emit_unmount_list,
        emit_subprogram: root_handlers.emit_subprogram,
      }

      root_handlers.run_subprogram(entry_sp, base_ctx, true)

      const module_code = template.statements.ast(header_emitter.toString())
      const body_code = template.statements.ast(body_emitter.toString())

      const new_helpers = new Set(used_helpers)
      environment.imports.forEach((h) => new_helpers.delete(h))
      new_helpers.forEach((h) => environment.imports.add(h))

      if (new_helpers.size > 0) {
        return {
          tables: post_analyzed,
          module: [
            types.importDeclaration(
              Array.from(new_helpers).map((h) => types.importSpecifier(types.identifier(h), types.identifier(h))),
              types.stringLiteral(runtime_pkg)
            ),
            ...module_code,
          ],
          body: body_code,
        }
      }

      return {
        tables: post_analyzed,
        module: module_code,
        body: body_code,
      }
    },
  }

  TARGET_CONFIGS.set(target_instance, config)

  return target_instance
}
