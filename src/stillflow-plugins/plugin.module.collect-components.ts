import { traverse, types } from '@babel/core'

import { Component, ComponentEntry, HelperEntry, LexicalScope } from "@/stillflow-new-compiler/vm-abstracts/vm.target"
import { get_parameters, get_return_argument } from '@/stillflow-plugins/plugin.helpers'
import { unwrap } from '@/stillflow-new-compiler/00-00-shared/unwrap'

export type HelperFunction = types.FunctionExpression | types.ArrowFunctionExpression

const create_lexical_scope = (parent: LexicalScope | null): LexicalScope => {
  return {
    parent,
    helpers: new Map(),
    components: new Map()
  }
}

const clean_helper = (site: types.FunctionDeclaration | types.FunctionExpression | types.ArrowFunctionExpression): HelperFunction => {
  const cloned_node = types.cloneNode(site, true)
  const expression = types.isFunctionDeclaration(cloned_node) ? types.functionExpression(cloned_node.id, cloned_node.params, cloned_node.body, cloned_node.generator, cloned_node.async) : cloned_node

  return unwrap(expression) as HelperFunction
}

export function collect_file_components(file_ast: types.File, file_path: string) {
  const module_scope = create_lexical_scope(null)

  let current_scope = module_scope

  const export_map = new Map<string, ComponentEntry>()
  const export_helpers = new Map<string, HelperEntry>()

  const re_exports: Array<{ source: string; imported: string; exported: string }> = []
  const star_exports: string[] = []

  const function_scopes = new WeakMap<types.FunctionDeclaration | types.FunctionExpression | types.ArrowFunctionExpression, LexicalScope>()

  const get_or_create_scope = (site: types.FunctionDeclaration | types.FunctionExpression | types.ArrowFunctionExpression, parent: LexicalScope): LexicalScope => {
    let scope = function_scopes.get(site)

    if (scope === undefined) {
      scope = create_lexical_scope(parent)
      function_scopes.set(site, scope)
    }

    return scope
  }

  const register = (name: string, site: types.FunctionDeclaration | types.FunctionExpression | types.ArrowFunctionExpression, target_scope: LexicalScope) => {
    const inner_scope = get_or_create_scope(site, target_scope)
    const argument = get_return_argument(site)

    if (types.isJSXElement(argument) || types.isJSXFragment(argument)) {
      const component: Component = {
        kind: 'component',
        node: site,
        parameters: get_parameters(site.params),
        body: argument,
        filename: file_path,
        scope: null,
        lexical_scope: inner_scope,
        is_local: target_scope !== module_scope
      }

      target_scope.components.set(name, component)

      return component
    } else {
      const helper: HelperEntry = {
        kind: 'function',
        node: clean_helper(site),
        parameters: get_parameters(site.params),
        body: argument,
        filename: file_path,
        scope: null,
        lexical_scope: inner_scope,
        is_local: target_scope !== module_scope
      }

      target_scope.helpers.set(name, helper)

      return helper
    }
  }

  traverse(file_ast, {
    Function: {
      enter(path) {
        const site = path.node as types.FunctionDeclaration | types.FunctionExpression | types.ArrowFunctionExpression

        if (types.isFunctionDeclaration(site) && site.id && !path.parentPath.isExportDefaultDeclaration()) {
          register(site.id.name, site, current_scope)
        }

        current_scope = get_or_create_scope(site, current_scope)
      },
      exit() {
        if (current_scope.parent) {
          current_scope = current_scope.parent
        }
      }
    },
    VariableDeclarator(path) {
      const { id, init } = path.node

      if (!types.isIdentifier(id)) {
        return
      }

      if (!types.isFunctionExpression(init) && !types.isArrowFunctionExpression(init)) {
        return
      }

      register(id.name, init, current_scope)
    }
  })

  for (const node of file_ast.program.body) {
    // export { something } from './'
    if (types.isExportNamedDeclaration(node)) {
      if (node.declaration) {
        if (types.isFunctionDeclaration(node.declaration) && node.declaration.id) {
          const name = node.declaration.id.name
          const component = module_scope.components.get(name)
          const helper = module_scope.helpers.get(name)

          if (helper) {
            export_helpers.set(name, helper)
          }

          if (component) {
            export_map.set(name, component)
          }
        } else if (types.isVariableDeclaration(node.declaration)) {
          for (const declaration of node.declaration.declarations) {
            if (types.isIdentifier(declaration.id) && (types.isFunctionExpression(declaration.init) || types.isArrowFunctionExpression(declaration.init))) {
              const name = declaration.id.name
              const component = module_scope.components.get(name)
              const helper = module_scope.helpers.get(name)

              if (helper) {
                export_helpers.set(name, helper)
              }

              if (component) {
                export_map.set(name, component)
              }
            }
          }
        }
      } else {
        for (const spec of node.specifiers) {
          if (!types.isExportSpecifier(spec)) {
            continue
          }

          const exported = types.isIdentifier(spec.exported) ? spec.exported.name : spec.exported.value
          const local_name = types.isIdentifier(spec.local) ? spec.local.name : exported

          if (node.source) {
            re_exports.push({ source: node.source.value, imported: local_name, exported })
          } else {
            const component = module_scope.components.get(local_name)
            const helper = module_scope.helpers.get(local_name)

            if (component) {
              export_map.set(exported, component)
            }

            if (helper) {
              export_helpers.set(exported, helper)
            }
          }
        }
      }
    }

    // export default something
    if (types.isExportDefaultDeclaration(node)) {
      const decl = node.declaration

      if (types.isFunctionDeclaration(decl) || types.isArrowFunctionExpression(decl) || types.isFunctionExpression(decl)) {
        const name = types.isFunctionDeclaration(decl) && decl.id ? decl.id.name : 'default'
        const component = register(name, decl, module_scope)

        if (component.kind === 'component') {
          export_map.set('default', component)
        }
      } else if (types.isIdentifier(decl)) {
        const name = decl.name
        const component = module_scope.components.get(name)
        const helper = module_scope.helpers.get(name)

        if (helper) {
          export_helpers.set(name, helper)
        }

        if (component) {
          export_map.set(name, component)
        }
      }
    }

    // export * from './'
    if (types.isExportAllDeclaration(node)) {
      star_exports.push(node.source.value)
    }
  }

  return {
    root_scope: module_scope,
    locals: module_scope.components,
    exports: export_map,
    local_helpers: module_scope.helpers,
    export_helpers,
    star_exports,
    re_exports
  }
}