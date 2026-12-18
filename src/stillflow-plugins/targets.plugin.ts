import { Options } from "@/stillflow-new-compiler/vm-abstracts"
import { CORE_TARGET_ID } from "@/stillflow-new-compiler/vm-abstracts/vm.instruction"
import { NodePath, PluginObject, types } from "@babel/core"
import { extract_imports_from_body } from "@/stillflow-plugins/plugin.module.collect-imports"

import collect_transitive_components_factory from "@/stillflow-plugins/plugin.module.collect-transitive"
import { collect_file_components } from "@/stillflow-plugins/plugin.module.collect-components"
import { compile_from } from "@/stillflow-plugins/plugin.compile"

export default function StillflowTargets({ babel, node_module, path, fs, parser }, options: Options) {
  const { types } = babel
  const collect_transitive_components = collect_transitive_components_factory({ path, node_module, fs, parser })

  const already_used_imports = new Set<string>()

  return function StillflowTarget(): PluginObject<any> {
    return {
      name: "stillflow-aot",
      visitor: {
        Program: {
          enter(program_path, state) {
            const components = collect_file_components(types.file(program_path.node), state.filename || 'unknown')

            collect_transitive_components(extract_imports_from_body(program_path.node.body), components.locals, components.local_helpers, state.filename || 'unknown')

            compile_from(program_path.node, { uid: 0 }, {
              components,
              filename: state.filename || 'unknown',
              options,
              imports: already_used_imports,
              program_path,
              is_root: true
            })

            already_used_imports.clear()
          }
        }
      }
    }
  }
}