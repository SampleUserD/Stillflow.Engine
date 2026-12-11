import { types } from "@babel/core"

import { Import } from "@/stillflow-new-compiler/vm-abstracts/vm.target"

export function extract_imports_from_body(statements: types.Statement[]): Map<string, Import> {
  const imports = new Map<string, Import>()

  for (const node of statements) {
    if (!types.isImportDeclaration(node)) {
      continue
    }

    for (const spec of node.specifiers) {
      const name = types.isImportDefaultSpecifier(spec) ? "default"
        : types.isImportSpecifier(spec) && types.isIdentifier(spec.imported) ? spec.imported.name : String()

      if (name) {
        imports.set(spec.local.name, { source: node.source.value, imported_name: name, is_default: name === 'default' })
      }
    }
  }

  return imports
}