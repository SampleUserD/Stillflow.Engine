import { types } from '@babel/core'

import { Component } from "@/stillflow-new-compiler/vm-abstracts/vm.target"
import { get_parameters, get_return_argument } from '@/stillflow-plugins/plugin.helpers'

export function collect_file_components(file_ast: types.File, file_path: string) {
  const local_map = new Map<string, Component>()
  const export_map = new Map<string, Component>()

  const re_exports: Array<{ source: string; imported: string; exported: string }> = []
  const star_exports: string[] = []

  const register = (name: string, site: types.FunctionDeclaration | types.FunctionExpression | types.ArrowFunctionExpression) => {
    const argument = get_return_argument(site)

    if (!types.isJSXElement(argument) && !types.isJSXFragment(argument)) {
      return null
    }

    const component: Component = {
      node: site,
      parameters: get_parameters(site.params),
      body: argument,
      filename: file_path,
      scope: null,
    }

    local_map.set(name, component)

    return component
  }

  for (const node of file_ast.program.body) {
    if (types.isFunctionDeclaration(node) || types.isArrowFunctionExpression(node)) {
      if (node.id !== undefined) {
        register(node.id.name, node)
      }
    }

    if (types.isVariableDeclaration(node)) {
      for (const declaration of node.declarations) {
        if (types.isIdentifier(declaration.id) && (types.isFunctionExpression(declaration.init) || types.isArrowFunctionExpression(declaration.init))) {
          register(declaration.id.name, declaration.init)
        }
      }
    }

    // export { something } from './'
    if (types.isExportNamedDeclaration(node)) {
      if (node.declaration) {
        if (types.isFunctionDeclaration(node.declaration) && node.declaration.id) {
          const component = register(node.declaration.id.name, node.declaration)

          if (component) {
            export_map.set(node.declaration.id.name, component)
          }
        } else if (types.isVariableDeclaration(node.declaration)) {
          for (const declaration of node.declaration.declarations) {
            if (types.isIdentifier(declaration.id) && (types.isFunctionExpression(declaration.init) || types.isArrowFunctionExpression(declaration.init))) {
              const component = register(declaration.id.name, declaration.init)

              if (component !== null) {
                export_map.set(declaration.id.name, component)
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
          const local_name = types.isIdentifier(spec.exported) ? spec.exported.name : 'default'

          if (node.source) {
            re_exports.push({ source: node.source.value, imported: local_name, exported })
          } else {
            const existing = local_map.get(local_name)

            if (existing !== undefined) {
              export_map.set(exported, existing)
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
        const component = register(name, decl)

        if (component !== null) {
          export_map.set('default', component)
        }
      } else if (types.isIdentifier(decl)) {
        const existing = local_map.get(decl.name)

        if (existing !== undefined) {
          export_map.set('default', existing)
        }
      }
    }

    // export * from './'
    if (types.isExportAllDeclaration(node)) {
      star_exports.push(node.source.value)
    }
  }

  return {
    locals: local_map,
    exports: export_map,
    re_exports,
    star_exports
  }
}