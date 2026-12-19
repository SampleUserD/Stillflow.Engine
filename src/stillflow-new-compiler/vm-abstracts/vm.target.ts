import type { CompilationTables } from "@/stillflow-new-compiler/00-00-shared"
import type { VMStillflowOptions } from "@/stillflow-new-compiler/vm-abstracts/vm.options"
import type { Scope, types } from "@babel/core"

interface Entry<K extends string> {
  kind: K,
  node: types.Node,
  parameters: {
    ids: string[],
    defaults: Record<string, string>
  },
  filename: string,
  scope: Scope | null
  lexical_scope: LexicalScope
  is_local: boolean
}

export interface HelperEntry extends Entry<'function'> {
  body: types.Node
}

export interface ComponentEntry extends Entry<'component'> {
  body: types.JSXElement | types.JSXFragment
}

export interface LexicalScope {
  readonly parent: LexicalScope | null
  readonly helpers: Map<string, HelperEntry>
  readonly components: Map<string, ComponentEntry>
}

export type Component = HelperEntry | ComponentEntry

export type Import = {
  source: string,
  imported_name: string,
  is_default: boolean
}

export interface VMChunk {
  tables: CompilationTables
  module: types.Statement[],
  body: types.Statement[]
}

interface Environment {
  readonly scope: LexicalScope,
  readonly components: Map<string, ComponentEntry>,
  readonly helpers: Map<string, HelperEntry>,
  readonly uid: number
  readonly imports: Set<string>
  readonly targets: VMStillflowOptions['targets']
  readonly is_root: boolean
  readonly patched_roots: Set<string>
  readonly filename: string

  append_module(statements: readonly types.Statement[]): void
  compile(root: types.Node): void
}

export interface VMTarget {
  main(descriptor: types.JSXElement, environment: Environment): VMChunk
}