import type { types } from '@babel/core'
import type { ModuleId } from '@/stillflow-final-compiler/00-core/ids'

export type ResolveResult =
  | { readonly kind: 'internal'; readonly path: string }
  | { readonly kind: 'external'; readonly specifier: string }
  | Error

export type ModuleImportLink =
  | { readonly kind: 'internal'; readonly module: ModuleId; readonly name: string }
  | { readonly kind: 'external'; readonly specifier: string; readonly imported_name: string }

export interface ImportInfo {
  readonly source: string
  readonly imported_name: string // 'default' для default-импорта
  readonly local_name: string
}

export interface ExportEntry {
  readonly local_name: string    // локальное имя в файле или 'default' (для безымянного export default)
  readonly exported_name: string // экспортируемое имя или 'default'
}

export type ExportInfo =
  | { readonly kind: 'export'; readonly names: readonly ExportEntry[] }
  | { readonly kind: 'reexport'; readonly source: string; readonly names: readonly ExportEntry[] }
  | { readonly kind: 'star-reexport'; readonly source: string }

export interface ResolvedSymbolLink {
  readonly module: ModuleId
  readonly name: string // оригинальное локальное имя в модуле-источнике
}

export interface ModuleNode {
  readonly id: ModuleId
  readonly path: string
  readonly ast: types.File
  // local_name в текущем файле -> откуда и под каким именем импортирован
  readonly imports: ReadonlyMap<string, ModuleImportLink>
  // exported_name из этого файла -> где реально объявлен
  readonly exports: ReadonlyMap<string, ResolvedSymbolLink>
}

export interface ModuleGraph {
  readonly entry: ModuleId
  readonly modules: ReadonlyMap<ModuleId, ModuleNode>
  // Порядок обхода для 02-parse (от листьев к корню)
  readonly order: readonly ModuleId[]
}
