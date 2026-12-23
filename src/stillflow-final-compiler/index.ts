import type { TargetDefinition } from './07-lowering/plugin'
import { ModuleGraphBuilder } from './01-module-graph/module-graph'
import { parse_module_graph } from './02-parse/parse-module'
import { analyze_semantics } from './03-semantics/analyze-semantics'
import { inline_project } from './04-inliner/inline-hir'
import { analyze_reactivity } from './05-analysis/analyze-reactivity'
import { desugar_project } from './06-desugar/desugar-project'
import { lower_project } from './07-lowering/lower-project'
import { control_flow_plugin } from './07-lowering/plugins/control-flow'
import { dom_templates_plugin } from './07-lowering/plugins/dom-templates'
import { dom_specifics_plugin } from './07-lowering/plugins/dom-specifics'
import { generate_module_code } from './08-codegen/generate-module'
import { synthesize_helpers_module } from './08-codegen/synthesize-helpers'
import { ResolveResult } from '@/stillflow-final-compiler/01-module-graph/types'

export interface CompileOptions {
  readonly entry_path: string
  readonly read_file: (file_path: string) => string
  readonly resolve: (specifier: string, importer: string) => Promise<ResolveResult> | ResolveResult
  readonly default_target?: TargetDefinition
  readonly targets?: ReadonlyMap<string, TargetDefinition>
  readonly module_uid?: number
}

export interface CompileOutput {
  readonly entry_code: string
  readonly helpers_code: string
  readonly required_for_helpers: ReadonlySet<number>
  readonly required_if_helpers: ReadonlySet<number>
  readonly required_runtime_helpers: ReadonlySet<string>
}

export const default_dom_target: TargetDefinition = {
  target_id: 'dom',
  runtime_pkg: '@stillflow/engine',
  helpers_pkg: 'stillflow:helpers',
  features: [
    dom_templates_plugin, // priority: 20 (SoA + <template> + NavTrie)
    dom_specifics_plugin, // priority: 10 (DOM elements, text, props, events)
    control_flow_plugin,  // priority: 10 (<if>, AoS <for>, <mount>, <target>, recursion)
  ],
}

export async function compile_project(options: CompileOptions): Promise<CompileOutput | Error> {
  const default_target = options.default_target ?? default_dom_target
  const targets = options.targets ?? new Map([[default_target.target_id, default_target]])
  const uid = options.module_uid ?? 1

  // Фаза 0: Граф модулей и разрешение импортов/экспортов
  const graph = await new ModuleGraphBuilder(options.read_file, options.resolve).connect(options.entry_path)

  if (graph instanceof Error) {
    return graph
  }

  // Фаза 1: Парсинг AST -> SurfaceHIR + SymbolTable + транзитивные захваты
  const parsed = parse_module_graph(graph)

  if (parsed instanceof Error) {
    return parsed
  }

  // Фаза 2: Семантика (CallGraph, рекурсия, hoistable, PathTrie + Bloom-маски)
  const semantics = analyze_semantics(parsed)

  if (semantics instanceof Error) {
    return semantics
  }

  // Фаза 3: Инлайнинг (<let>, jsx-expr, Zero-Copy / Clone компонентов)
  const inlined = inline_project(parsed, semantics)

  if (inlined instanceof Error) {
    return inlined
  }

  // Фаза 4: Реактивный анализ (dirty_masks, static_nodes, clonable_nodes)
  const analysis = analyze_reactivity(inlined)

  // Фаза 5: Дешугаринг -> атомарный CoreHIR (mount / patch / unmount + ForFlags / IfFlags)
  const desugared = desugar_project(inlined, analysis)

  if (desugared instanceof Error) {
    return desugared
  }

  // Фаза 6: Понижение в плоский LIR (Lambda Lifting + стековые таргеты)
  const program_module = lower_project(desugared, default_target, targets, uid)

  if (program_module instanceof Error) {
    return program_module
  }

  // Фаза 7: Кодогенерация плоского JS + синтез специализированных хелперов
  const generated = generate_module_code(program_module, uid, default_target, targets, parsed)
  const helpers_code = synthesize_helpers_module({
    for_flags: generated.required_for_helpers,
    if_flags: generated.required_if_helpers,
  })

  return {
    entry_code: generated.code,
    helpers_code,
    required_for_helpers: generated.required_for_helpers,
    required_if_helpers: generated.required_if_helpers,
    required_runtime_helpers: generated.required_runtime_helpers,
  }
}

