import { NodePath, traverse, types } from "@babel/core"
import { collect_file_components } from "@/stillflow-plugins/plugin.module.collect-components"
import { CORE_TARGET_ID } from "@/stillflow-new-compiler/vm-abstracts/vm.instruction"
import { Options } from "@/stillflow-new-compiler/vm-abstracts"
import { HelperEntry, LexicalScope } from "@/stillflow-new-compiler/vm-abstracts/vm.target"

function extract_member_segments(node: types.Node): string[] | null {
  if (types.isIdentifier(node)) {
    return [node.name]
  }

  if (types.isMemberExpression(node) && !node.computed && types.isIdentifier(node.property)) {
    const base = extract_member_segments(node.object)
    return base ? [...base, node.property.name] : null
  }

  return null
}

export function collect_observe_paths(expr: types.Node, out: string[][]): void {
  if (types.isIdentifier(expr)) {
    out.push([expr.name])

    return
  }

  if (types.isMemberExpression(expr)) {
    const path = extract_member_segments(expr)

    if (path) {
      out.push(path)
    }

    return
  }

  if (types.isAssignmentExpression(expr)) {
    const path = extract_member_segments(expr.left)

    if (path) {
      out.push(path)
    }

    return
  }

  if (types.isUpdateExpression(expr)) {
    const path = extract_member_segments(expr.argument)

    if (path) {
      out.push(path)
    }

    return
  }

  if (types.isCallExpression(expr)) {
    if (types.isIdentifier(expr.callee)) {
      out.push([expr.callee.name])
    } else if (types.isMemberExpression(expr.callee)) {
      // Для controller.items.attach(...) извлекаем точный путь объекта ['controller', 'items']
      const callee_path = extract_member_segments(expr.callee)

      if (callee_path && callee_path.length > 1) {
        out.push(callee_path.slice(0, -1))
      } else if (callee_path && callee_path.length === 1) {
        out.push(callee_path)
      }
    }

    return
  }

  if (types.isSequenceExpression(expr)) {
    for (const sub of expr.expressions) {
      collect_observe_paths(sub, out)
    }
  }
}


function expand_observe_calls(scope_node: types.Node, target_name: '$self' | '$root', get_mask: (path: string[]) => number): void {
  traverse(scope_node, {
    noScope: true,
    CallExpression(path) {
      if (!types.isIdentifier(path.node.callee, { name: '$patch' })) {
        return
      }

      const args = path.node.arguments

      if (args.length !== 2 || !types.isIdentifier(args[0], { name: target_name })) {
        return
      }

      if (!types.isExpression(args[1])) {
        return
      }

      const mutated_paths: string[][] = []

      collect_observe_paths(args[1], mutated_paths)

      let combined_mask = 0

      if (mutated_paths.length === 0) {
        combined_mask = -1
      } else {
        for (const segments of mutated_paths) {
          const bit = get_mask(segments)

          if (bit === -1) {
            combined_mask = -1
            break
          }

          combined_mask |= bit
        }
      }

      if (combined_mask === 0) {
        path.replaceWith(args[1])
      } else {
        const mask_arg =
          combined_mask < 0
            ? types.unaryExpression('-', types.numericLiteral(Math.abs(combined_mask)))
            : types.numericLiteral(combined_mask)

        path.replaceWith(
          types.sequenceExpression([
            args[1],
            types.callExpression(types.identifier(target_name), [mask_arg]),
          ])
        )
      }
    },
  })
}

function create_helper_entry(fn_node: types.FunctionExpression | types.ArrowFunctionExpression, lexical_scope: LexicalScope, filename: string): HelperEntry {
  const param_ids = fn_node.params.map((p, idx) =>
    types.isIdentifier(p) ? p.name : `__arg_${idx}`
  )

  return {
    kind: 'function',
    node: fn_node,
    body: fn_node.body,
    parameters: { ids: param_ids, defaults: {} },
    filename,
    scope: null,
    lexical_scope,
    is_local: false
  }
}

function build_local_lexical_scope(jsx_path: NodePath, root_scope: LexicalScope, filename: string): LexicalScope {
  const blocks: types.BlockStatement[] = []

  for (let curr: NodePath | null = jsx_path.parentPath; curr; curr = curr.parentPath) {
    if (types.isBlockStatement(curr.node)) {
      blocks.push(curr.node)
    }
  }

  if (blocks.length === 0) {
    return root_scope
  }

  let current_scope = root_scope

  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i]
    const helpers = new Map<string, HelperEntry>()
    const block_scope: LexicalScope = {
      parent: current_scope,
      helpers,
      components: new Map(),
    }

    for (const stmt of block.body) {
      if (types.isFunctionDeclaration(stmt) && stmt.id) {
        const expr = types.functionExpression(stmt.id, stmt.params, stmt.body, stmt.generator, stmt.async)

        helpers.set(stmt.id.name, create_helper_entry(expr, block_scope, filename))
      } else if (types.isVariableDeclaration(stmt)) {
        for (const decl of stmt.declarations) {
          if (
            types.isIdentifier(decl.id) &&
            decl.init &&
            (types.isArrowFunctionExpression(decl.init) || types.isFunctionExpression(decl.init))
          ) {
            helpers.set(decl.id.name, create_helper_entry(decl.init, block_scope, filename))
          }
        }
      }
    }

    if (helpers.size > 0) {
      current_scope = block_scope
    }
  }

  return current_scope
}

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

  const patched_roots = new Set<string>()

  traverse(program_path.node, {
    noScope: true,
    CallExpression(path) {
      if (!types.isIdentifier(path.node.callee, { name: '$patch' })) {
        return
      }

      const args = path.node.arguments

      if (args.length !== 2) {
        return
      }

      const paths: string[][] = []

      collect_observe_paths(args[1], paths)

      for (const p of paths) {
        if (p.length > 0) {
          patched_roots.add(p[0])
        }
      }
    },
  })

  for (const jsx_path of paths.reverse()) {
    try {
      const call_path = jsx_path.parentPath

      const is_top_level_root = is_root && call_path.getFunctionParent() === null
      const local_scope = build_local_lexical_scope(jsx_path, components.root_scope, filename)

      const program = options.targets[CORE_TARGET_ID].main(jsx_path.node, {
        scope: local_scope,
        helpers: local_scope.helpers,
        components: local_scope.components,
        imports,
        targets: options.targets,
        append_module: (statements: types.Statement[]) => {
          if (statements.length > 0) {
            program_path.unshiftContainer('body', statements)
          }
        },
        compile: (root: types.Node) => compile_from(root, counter, { options, filename, components, program_path, imports, is_root: false }),
        uid: counter.uid++,
        is_root: is_top_level_root,
        patched_roots,
        filename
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

      if (is_top_level_root) {
        expand_observe_calls(program_path.node, '$root', (p) => program.tables.bitmask_trie.get_invalidation_mask(p))
      }

      expand_observe_calls(functional_module, '$self', (p) => program.tables.bitmask_trie.get_invalidation_mask(p))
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