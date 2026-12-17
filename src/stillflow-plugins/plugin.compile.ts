import { NodePath, traverse, types } from "@babel/core"
import { collect_file_components } from "@/stillflow-plugins/plugin.module.collect-components"
import { CORE_TARGET_ID } from "@/stillflow-new-compiler/vm-abstracts/vm.instruction"
import { Options } from "@/stillflow-new-compiler/vm-abstracts"

export function compile_from(root: types.Node, counter: { uid: number }, { options, filename, components, program_path, imports }: { options: Options, filename: string, components: ReturnType<typeof collect_file_components>, program_path: NodePath<types.Program>, imports: Set<string> }) {
  const paths: NodePath<types.JSXElement>[] = []

  traverse(root, {
    noScope: true,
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

      paths.push(jsx_path)
    }
  })

  for (const jsx_path of paths.reverse()) {
    try {
      const call_path = jsx_path.parentPath

      const program = options.targets[CORE_TARGET_ID].main(jsx_path.node, {
        scope: components.root_scope,
        helpers: components.local_helpers,
        components: components.locals,
        imports,
        targets: options.targets,
        append_module: (statements: types.Statement[]) => {
          if (statements.length > 0) {
            program_path.unshiftContainer('body', statements)
          }
        },
        compile: (root: types.Node) => compile_from(root, counter, { options, filename, components, program_path, imports }),
        uid: counter.uid++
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
      console.error(`[stillflow] Failed to compile JSX in ${filename}: `, error)
    }
  }

  clear_from_jsx(root)
}

export function clear_from_jsx(root: types.Node) {
  traverse(root, {
    noScope: true,
    JSXElement(path) {
      path.replaceWith(types.nullLiteral())
    }
  })
}