import { collect_file_components } from "@/stillflow-plugins/plugin.module.collect-components"
import { extract_imports_from_body } from '@/stillflow-plugins/plugin.module.collect-imports'
import resolve_import_factory from '@/stillflow-plugins/plugin.module.resolve'

export type ModuleEntry = ReturnType<typeof collect_file_components> & {
  imports: ReturnType<typeof extract_imports_from_body>
  resolved_reexports?: boolean
}

export const module_cache = new Map<string, ModuleEntry>()

export default function ({ parser, path, node_module, fs }) {
  const { parse } = parser
  const { readFileSync } = fs
  const resolve_import = resolve_import_factory({ path, node_module, fs })

  return function load_module_entry(file_path: string, resolving_stack = new Set<string>()): ModuleEntry | null {
    let entry = module_cache.get(file_path)

    if (!entry) {
      const raw_ast = parse(readFileSync(file_path, 'utf-8'), {
        sourceType: 'module',
        plugins: ['jsx', 'typescript'],
      })

      if (!raw_ast) {
        return null
      }

      entry = {
        ...collect_file_components(raw_ast, file_path),
        imports: extract_imports_from_body(raw_ast.program.body),
      }

      module_cache.set(file_path, entry)
    }

    // Если реэкспорты для этого модуля ещё не развёрнуты — разворачиваем один раз
    if (!entry.resolved_reexports && !resolving_stack.has(file_path)) {
      resolving_stack.add(file_path)

      // 1. export { A as B } from './source'
      for (const item of entry.re_exports) {
        const target_path = resolve_import(item.source, file_path)

        if (target_path instanceof Error) {
          continue
        }

        const target_entry = load_module_entry(target_path, resolving_stack)
        const component = target_entry?.exports.get(item.imported)

        if (component !== undefined) {
          entry.exports.set(item.exported, component)
        }
      }

      // 2. export * from './source' (по стандарту ES-модулей default не реэкспортируется через *)
      for (const source of entry.star_exports) {
        const target_path = resolve_import(source, file_path)

        if (target_path instanceof Error) continue

        const target_entry = load_module_entry(target_path, resolving_stack)

        if (!target_entry) {
          continue
        }

        for (const [export_name, component] of target_entry.exports) {
          if (export_name !== 'default' && !entry.exports.has(export_name)) {
            entry.exports.set(export_name, component)
          }
        }
      }

      resolving_stack.delete(file_path)

      entry.resolved_reexports = true
    }

    return entry
  }
}