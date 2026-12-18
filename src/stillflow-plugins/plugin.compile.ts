import { NodePath, traverse, types } from "@babel/core"
import { collect_file_components } from "@/stillflow-plugins/plugin.module.collect-components"
import { CORE_TARGET_ID } from "@/stillflow-new-compiler/vm-abstracts/vm.instruction"
import { Options } from "@/stillflow-new-compiler/vm-abstracts"

export function compile_from(root: types.Node, counter: { uid: number }, { options, filename, components, program_path, imports, is_root }: { options: Options, filename: string, components: ReturnType<typeof collect_file_components>, program_path: NodePath<types.Program>, imports: Set<string>, is_root: boolean }) {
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

  if (is_root) {
    const top_level_roots = paths.filter((p) => p.parentPath.getFunctionParent() === null)

    if (top_level_roots.length > 1) {
      throw new Error(
        `[stillflow] Multiple root $(...) calls found in "${filename}". Only one top-level root is allowed per module.`
      )
    }

    if (program_path.scope.hasBinding('$root')) {
      throw new Error(
        `[stillflow] $root is already defined. Please remove the duplicate declaration.`
      )
    }

    program_path.unshiftContainer('body', [
      types.variableDeclaration('let', [types.variableDeclarator(types.identifier('$root'))]),
    ])
  }

  for (const jsx_path of paths.reverse()) {
    try {
      const call_path = jsx_path.parentPath

      const is_top_level_root = is_root && call_path.getFunctionParent() === null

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
        compile: (root: types.Node) => compile_from(root, counter, { options, filename, components, program_path, imports, is_root: false }),
        uid: counter.uid++,
        is_root: is_top_level_root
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