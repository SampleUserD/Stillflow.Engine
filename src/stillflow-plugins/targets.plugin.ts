import { Options } from "@/stillflow-new-compiler/vm-abstracts"
import { CORE_TARGET_ID } from "@/stillflow-new-compiler/vm-abstracts/vm.instruction"
import { NodePath, PluginObject, types } from "@babel/core"
import { extract_imports_from_body } from "@/stillflow-plugins/plugin.module.collect-imports"

import collect_transitive_components_factory from "@/stillflow-plugins/plugin.module.collect-transitive"
import { collect_file_components } from "@/stillflow-plugins/plugin.module.collect-components"

export default function StillflowTargets({ babel, node_module, path, fs, parser }, options: Options) {
  const { types } = babel
  const collect_transitive_components = collect_transitive_components_factory({ path, node_module, fs, parser })

  let uid = 0

  return function StillflowTarget(): PluginObject<any> {
    return {
      name: "stillflow-aot",
      visitor: {
        Program: {
          enter(program_path, state) {
            const components = collect_file_components(types.file(program_path.node), state.filename || 'unknown')

            collect_transitive_components(extract_imports_from_body(program_path.node.body), components.locals, components.local_helpers, state.filename || 'unknown')

            const jsx_elements: NodePath<types.JSXElement>[] = []

            program_path.traverse({
              CallExpression(path) {
                if (!types.isIdentifier(path.node.callee, { name: '$' })) {
                  return
                }

                const argument = path.node.arguments

                if (argument.length !== 1) {
                  return
                }

                const matches = types.isJSXElement(argument[0]) || types.isJSXFragment(argument[0])

                if (matches === false) {
                  return
                }

                const jsx_path = path.get('arguments.0') as NodePath<types.JSXElement>

                jsx_elements.push(jsx_path)
              }
            })

            for (const jsx_path of jsx_elements.reverse()) {
              try {
                const call_path = jsx_path.parentPath
                const program = options.targets[CORE_TARGET_ID].main(jsx_path.node, {
                  scope: components.root_scope,
                  helpers: components.local_helpers,
                  components: components.locals,
                  uid: uid++
                })

                if (!types.isCallExpression(call_path.node)) {
                  continue
                }

                const functional_module = types.functionExpression(
                  null,
                  [types.identifier('$parent'), types.assignmentPattern(types.identifier('$before'), types.nullLiteral())],
                  types.blockStatement(program.body)
                )

                if (program.module.length > 0) {
                  program_path.unshiftContainer('body', program.module)
                }

                call_path.replaceWith(functional_module)
              } catch (error) {
                console.error(`[stillflow] Failed to compile JSX in ${state.filename}: `, error)
              }
            }

            program_path.traverse({
              JSXElement(path) {
                path.replaceWith(types.nullLiteral())
              }
            })
          }
        }
      }
    }
  }
}