import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { compile_project } from '@/stillflow-final-compiler'
import type { TargetDefinition } from '@/stillflow-final-compiler/07-lowering/plugin'

export interface StillflowViteOptions {
  readonly default_target?: TargetDefinition
  readonly targets?: ReadonlyMap<string, TargetDefinition>
}

const VIRTUAL_HELPERS_ID = 'stillflow:helpers'
const RESOLVED_VIRTUAL_HELPERS_ID = '\0stillflow:helpers'

export function stillflow_plugin(options: StillflowViteOptions = {}): Plugin {
  // Накапливаем флаги хелперов со всех входных точек сборки
  const collected_for_flags = new Set<number>()
  const collected_if_flags = new Set<number>()

  let cached_helpers_code = String()

  return {
    name: 'vite-plugin-stillflow',
    enforce: 'pre',

    resolveId(id) {
      if (id === VIRTUAL_HELPERS_ID) {
        return RESOLVED_VIRTUAL_HELPERS_ID
      }

      return null
    },

    load(id) {
      if (id === RESOLVED_VIRTUAL_HELPERS_ID) {
        return cached_helpers_code
      }

      return null
    },

    async transform(code, id) {
      const clean_id = id.split('?')[0]

      if (!clean_id.endsWith('.tsx') && !clean_id.endsWith('.jsx')) {
        return null
      }

      if (!code.includes('$(')) {
        // Файл без корневого $(...) не является точкой входа: все его JSX-компоненты
        // уже заинлайнены в entry-файл, поэтому отдаём пустой модуль для Vite
        return { code: 'export {}', map: null }
      }

      const res = await compile_project({
        entry_path: clean_id,
        read_file: (file_path) => (file_path === clean_id ? code : fs.readFileSync(file_path, 'utf-8')),
        resolve: async (specifier, importer) => {
          if (specifier === '@stillflow/engine') {
            return { kind: 'external', specifier }
          }

          const resolved = await this.resolve(specifier, importer, { skipSelf: true })

          if (!resolved) {
            return new Error(`Cannot resolve "${specifier}" from "${importer}"`)
          }

          const clean_path = resolved.id.split('?')[0]

          if (clean_path.includes('node_modules')) {
            return { kind: 'external', specifier }
          }

          return { kind: 'internal', path: clean_path }
        },
        default_target: options.default_target,
        targets: options.targets,
      })

      if (res instanceof Error) {
        this.error(res.message)
      }

      for (const f of res.required_for_helpers) {
        collected_for_flags.add(f)
      }

      for (const f of res.required_if_helpers) {
        collected_if_flags.add(f)
      }

      cached_helpers_code = res.helpers_code

      return {
        code: res.entry_code,
        map: null,
      }
    },
  }
}
