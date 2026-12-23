import { type types } from '@babel/core'
import { parse } from '@babel/parser'
import { IdGenerator, type ModuleId } from '@/stillflow-final-compiler/00-core/ids'
import type { ExportEntry, ExportInfo, ImportInfo, ModuleGraph, ModuleImportLink, ModuleNode, ResolveResult, ResolvedSymbolLink } from './types'

interface RawModule {
  readonly path: string
  readonly ast: types.File
  readonly imports: readonly ImportInfo[]
  readonly exports: readonly ExportInfo[]
}

interface RawOrigin {
  readonly path: string
  readonly name: string
}

export class ModuleGraphBuilder {
  private readonly _raw_modules = new Map<string, RawModule>()

  constructor(private readonly _read_file: (file_path: string) => string, private readonly _resolve: (specifier: string, importer: string) => Promise<ResolveResult> | ResolveResult) { }

  // 2.3.1: Достаём локальное имя импорта, запрещая ImportNamespaceSpecifier (import * as ...)
  private get_local_import_name(specifier: types.ImportSpecifier | types.ImportDefaultSpecifier | types.ImportNamespaceSpecifier): string | Error {
    if (specifier.type === 'ImportNamespaceSpecifier') {
      return new Error(`Namespace imports ("import * as ${specifier.local.name}") are not supported`)
    }

    if (specifier.local.type !== 'Identifier') {
      return new Error(`Expected Identifier for import specifier, got ${specifier.local.type}`)
    }

    return specifier.local.name
  }

  private get_module_export_name(node: types.Identifier | types.StringLiteral): string {
    return node.type === 'Identifier' ? node.name : node.value
  }

  // 2.3.2: Извлекаем импорты только из верхнеуровневого program.body
  private get_imports_from(program: types.Program): ImportInfo[] | Error {
    const result: ImportInfo[] = []

    for (const stmt of program.body) {
      if (stmt.type !== 'ImportDeclaration') {
        continue
      }

      const source = stmt.source.value

      for (const spec of stmt.specifiers) {
        const local_name = this.get_local_import_name(spec)

        if (local_name instanceof Error) {
          return local_name
        }

        if (spec.type === 'ImportDefaultSpecifier') {
          result.push({ source, imported_name: 'default', local_name })
        } else if (spec.type === 'ImportSpecifier') {
          const imported_name = this.get_module_export_name(spec.imported)

          result.push({ source, imported_name, local_name })
        }
      }
    }

    return result
  }

  // 2.3.3: Извлекаем экспорты только из верхнеуровневого program.body
  private get_exports_from(program: types.Program): ExportInfo[] | Error {
    const result: ExportInfo[] = []

    for (const stmt of program.body) {
      if (stmt.type === 'ExportAllDeclaration') {
        result.push({ kind: 'star-reexport', source: stmt.source.value })

        continue
      }

      if (stmt.type === 'ExportDefaultDeclaration') {
        const decl = stmt.declaration
        const local_name =
          (decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') && decl.id
            ? decl.id.name
            : 'default'

        result.push({
          kind: 'export',
          names: [{ local_name, exported_name: 'default' }],
        })

        continue
      }

      if (stmt.type === 'ExportNamedDeclaration') {
        const names: ExportEntry[] = []

        // Вариант А: export const a = 1 / export function foo() {}
        if (stmt.declaration) {
          const decl = stmt.declaration

          if (decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') {
            if (decl.id) {
              names.push({ local_name: decl.id.name, exported_name: decl.id.name })
            }
          } else if (decl.type === 'VariableDeclaration') {
            for (const declarator of decl.declarations) {
              if (declarator.id.type !== 'Identifier') {
                return new Error(`Destructuring in export declaration is not supported yet`)
              }

              names.push({ local_name: declarator.id.name, exported_name: declarator.id.name })
            }
          }
        }

        // Вариант Б: export { a, b as c } или export { a, b as c } from './mod'
        for (const spec of stmt.specifiers) {
          if (spec.type !== 'ExportSpecifier') {
            return new Error(`Unsupported export specifier: ${spec.type}`)
          }

          if (spec.local.type !== 'Identifier') {
            return new Error(`Unsupported export specifier local name: ${spec.local.type}`)
          }

          const local_name = spec.local.name

          const exported_name = this.get_module_export_name(spec.exported)

          names.push({ local_name, exported_name })
        }

        if (stmt.source) {
          result.push({ kind: 'reexport', source: stmt.source.value, names })
        } else if (names.length > 0) {
          result.push({ kind: 'export', names })
        }
      }
    }

    return result
  }

  // Шаг 1: Рекурсивно загружаем и парсим все достижимые файлы (выдерживает взаимные циклы импортов)
  private async discover(file_path: string): Promise<Error | null> {
    if (this._raw_modules.has(file_path)) {
      return null
    }

    const code = this._read_file(file_path)

    const ast = parse(code, {
      sourceType: 'module',
      plugins: ['typescript', 'jsx'],
    })

    const imports = this.get_imports_from(ast.program)

    if (imports instanceof Error) {
      return imports
    }

    const exports = this.get_exports_from(ast.program)

    if (exports instanceof Error) {
      return exports
    }

    // Регистрируем ДО рекурсии, чтобы взаимные импорты (A <-> B) не уходили в бесконечный цикл
    this._raw_modules.set(file_path, { path: file_path, ast, imports, exports })

    for (const imp of imports) {
      const target = await this._resolve(imp.source, file_path)

      if (target instanceof Error) {
        return target
      }

      if (target.kind === 'external') {
        continue
      }

      const err = await this.discover(target.path)

      if (err) {
        return err
      }
    }

    for (const exp of exports) {
      if (exp.kind === 'reexport' || exp.kind === 'star-reexport') {
        const target = await this._resolve(exp.source, file_path)

        if (target instanceof Error) {
          return target
        }

        if (target.kind === 'external') {
          continue
        }

        const err = await this.discover(target.path)

        if (err) {
          return err
        }
      }
    }

    return null
  }

  // Рекурсивно находим первоисточник (path, local_name) сквозь любую цепочку реэкспортов и баррелей
  private async resolve_origin(file_path: string, export_name: string, visiting = new Set<string>()): Promise<RawOrigin | Error> {
    const visit_key = `${file_path}::${export_name}`

    if (visiting.has(visit_key)) {
      return new Error(`Circular re-export detected for "${export_name}" in ${file_path}`)
    }

    visiting.add(visit_key)

    const mod = this._raw_modules.get(file_path)

    if (!mod) {
      return new Error(`Module not loaded: ${file_path}`)
    }

    const import_by_local = new Map(mod.imports.map((i) => [i.local_name, i]))

    for (const exp of mod.exports) {
      if (exp.kind === 'export') {
        const entry = exp.names.find((n) => n.exported_name === export_name)

        if (entry) {
          // Случай: import { x } from './a'; export { x } (локальный реэкспорт импортированной переменной)
          const reexported_imp = import_by_local.get(entry.local_name)

          if (reexported_imp) {
            const target = await this._resolve(reexported_imp.source, file_path)

            if (target instanceof Error) {
              return target
            }

            if (target.kind === 'external') {
              continue
            }

            return this.resolve_origin(target.path, reexported_imp.imported_name, visiting)
          }

          return { path: file_path, name: entry.local_name }
        }
      } else if (exp.kind === 'reexport') {
        const entry = exp.names.find((n) => n.exported_name === export_name)

        if (entry) {
          const target = await this._resolve(exp.source, file_path)

          if (target instanceof Error) {
            return target
          }

          if (target.kind === 'external') {
            continue
          }

          return this.resolve_origin(target.path, entry.local_name, visiting)
        }
      }
    }

    // Проверяем star-reexport (export * from './...'), default по стандарту ES не реэкспортируется через *
    if (export_name !== 'default') {
      for (const exp of mod.exports) {
        if (exp.kind !== 'star-reexport') {
          continue
        }

        const target = await this._resolve(exp.source, file_path)

        if (target instanceof Error) {
          return target
        }

        if (target.kind === 'external') {
          continue
        }

        const found = await this.resolve_origin(target.path, export_name, new Set(visiting))

        if (found instanceof Error === false) {
          return found
        }
      }
    }

    return new Error(`Export "${export_name}" not found in ${file_path}`)
  }

  // Шаг 2: Связываем все импорты/экспорты, назначаем ModuleId и строим топологический порядок
  public async connect(entry_path: string): Promise<ModuleGraph | Error> {
    const discover_err = await this.discover(entry_path)

    if (discover_err) {
      return discover_err
    }

    // 1. Раздаём ModuleId всем найденным файлам
    const id_gen = new IdGenerator()
    const id_by_path = new Map<string, ModuleId>()

    for (const path of this._raw_modules.keys()) {
      id_by_path.set(path, id_gen.allocate<ModuleId>())
    }

    // 2. Связываем импорты и экспорты каждого модуля с первоисточниками
    const modules = new Map<ModuleId, ModuleNode>()

    for (const [path, raw] of this._raw_modules) {
      const mod_id = id_by_path.get(path)!
      const resolved_imports = new Map<string, ModuleImportLink>()
      const resolved_exports = new Map<string, ResolvedSymbolLink>()

      for (const imp of raw.imports) {
        const target_path = await this._resolve(imp.source, path)

        if (target_path instanceof Error) {
          return target_path
        }

        if (target_path.kind === 'external') {
          resolved_imports.set(imp.local_name, {
            kind: 'external',
            specifier: target_path.specifier,
            imported_name: imp.imported_name,
          })

          continue
        }

        const origin = await this.resolve_origin(target_path.path, imp.imported_name)

        if (origin instanceof Error) {
          return origin
        }

        resolved_imports.set(imp.local_name, {
          kind: 'internal',
          module: id_by_path.get(origin.path)!,
          name: origin.name,
        })
      }

      for (const exp of raw.exports) {
        if (exp.kind === 'export' || exp.kind === 'reexport') {
          for (const entry of exp.names) {
            const origin = await this.resolve_origin(path, entry.exported_name)

            if (origin instanceof Error) {
              return origin
            }

            resolved_exports.set(entry.exported_name, {
              module: id_by_path.get(origin.path)!,
              name: origin.name,
            })
          }
        }
      }

      modules.set(mod_id, {
        id: mod_id,
        path,
        ast: raw.ast,
        imports: resolved_imports,
        exports: resolved_exports,
      })
    }

    // 3. Топологическая сортировка (от листьев к корню, устойчивая к взаимным циклам импортов)
    const order: ModuleId[] = []
    const visited = new Set<ModuleId>()

    const visit = (id: ModuleId) => {
      if (visited.has(id)) {
        return
      }

      visited.add(id)
      const node = modules.get(id)!

      for (const link of node.imports.values()) {
        if (link.kind === 'internal') {
          visit(link.module)
        }
      }

      order.push(id)
    }

    const entry_id = id_by_path.get(entry_path)!

    visit(entry_id)

    return { entry: entry_id, modules, order }
  }
}
