import resolve_import_factory from "@/stillflow-plugins/plugin.module.resolve"
import load_module_entry_factory from "@/stillflow-plugins/plugin.module.load-entry"

import { extract_imports_from_body } from "@/stillflow-plugins/plugin.module.collect-imports"
import { Component, HelperEntry } from "@/stillflow-new-compiler/vm-abstracts/vm.target"

export default function ({ path, node_module, fs, parser }) {
  const resolve_import = resolve_import_factory({ path, node_module, fs })
  const load_module_entry = load_module_entry_factory({ path, parser, node_module, fs })

  return function collect_transitive_components(file_imports: ReturnType<typeof extract_imports_from_body>, components: Map<string, Component>, helpers: Map<string, HelperEntry>, base_file: string, visited_modules = new Set<string>()) {
    for (const [local_alias, meta] of file_imports) {
      const target_path = resolve_import(meta.source, base_file)

      if (target_path instanceof Error) {
        console.error(`[stillflow] Could not import file "${meta.source}": `, target_path)
        continue
      }

      const entry = load_module_entry(target_path)

      if (!entry) {
        continue
      }

      const imported_helper = entry.export_helpers?.get(meta.imported_name)

      if (imported_helper && !helpers.has(local_alias)) {
        helpers.set(local_alias, imported_helper)
      }

      // Добавляем сам импортированный компонент под его локальным алиасом
      const imported_component = entry.exports.get(meta.imported_name)

      if (imported_component) {
        if (!components.has(local_alias)) {
          components.set(local_alias, imported_component)
        }

        const owner_file = imported_component.filename
        const owner_module = owner_file === target_path ? entry : load_module_entry(owner_file)

        if (owner_file !== undefined && visited_modules.has(owner_file) === false) {
          visited_modules.add(owner_file)

          for (const [key, value] of owner_module.local_helpers ?? []) {
            if (!helpers.has(key)) {
              helpers.set(key, value)
            }
          }

          for (const [key, value] of owner_module.locals) {
            if (!components.has(key)) {
              components.set(key, value)
            }
          }

          collect_transitive_components(owner_module.imports, components, helpers, owner_file, visited_modules)
        }
      }
    }
  }
}