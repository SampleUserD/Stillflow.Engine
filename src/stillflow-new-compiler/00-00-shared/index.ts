import { ProgramBuilder, SubProgramBuilder } from '@/stillflow-new-compiler/00-00-shared/builder'
import type { RegId } from '@/stillflow-new-compiler/00-00-shared/types'
import { Options } from '@/stillflow-new-compiler/vm-abstracts'
import type { ComponentEntry, HelperEntry, LexicalScope } from '@/stillflow-new-compiler/vm-abstracts/vm.target'
import type { types } from '@babel/core'

export type NodeId = number & { readonly __brand: 'NodeId' }

export class NodeIdGenerator {
  private _current: NodeId = 0 as NodeId

  public next(): NodeId {
    return this._current++ as NodeId
  }

  public get current() {
    return this._current
  }
}

// [01-00-CONVERSION]

export type BasicNode<K extends string> = {
  readonly id: NodeId
  readonly kind: K
}

export interface RawExpressionNode extends BasicNode<'expression'> {
  readonly expression: types.Expression
}

export type ExpressionNode = RawExpressionNode

export interface ElementNode extends BasicNode<'element'> {
  readonly tag: string
  readonly attributes: Attribute[]
  readonly children: readonly HIRNode[]
}

export interface TextNode extends BasicNode<'text'> {
  readonly text: string
}

export type Attribute =
  | { readonly kind: 'named', readonly name: string, readonly value: HIRNode }
  | { readonly kind: 'boolean', readonly name: string }

export type HIRNode =
  | ElementNode
  | TextNode
  | RawExpressionNode

// [02-00-SEMANTICS]

export type VariableOrigin = 'local-let' | 'loop-item' | 'loop-index' | 'property' | 'global'

export type Semantics =
  | {
    readonly kind: 'native-element',
    readonly statics: Readonly<Record<string, string>>,
    readonly dynamics: Readonly<Record<string, RawExpressionNode>>,
    readonly events: Readonly<Record<string, RawExpressionNode>>
  }
  | { readonly kind: 'for-loop', readonly select_attribute: { readonly kind: 'named', readonly name: string, readonly value: RawExpressionNode } }
  | { readonly kind: 'branch-head', readonly condition: { readonly kind: 'named', readonly name: string, readonly value: RawExpressionNode }, readonly tail: readonly HIRNode[] }
  | { readonly kind: 'branch-tail', readonly condition: { readonly kind: 'named', readonly name: string, readonly value: RawExpressionNode } | null }
  | {
    readonly kind: 'let-scope',
    readonly variables: Readonly<Record<string, HIRNode>>
  }
  | { readonly kind: 'component-call', readonly name: string, readonly attributes: readonly Attribute[] }
  | { readonly kind: 'mount-call', readonly value: RawExpressionNode }
  | { readonly kind: 'target-boundary', readonly target_id: string, readonly context_expression?: RawExpressionNode }

export class SemanticScope {
  public constructor(
    private readonly _parent: SemanticScope | null = null,
    private readonly _variables: ReadonlyMap<string, VariableOrigin>,
    private readonly _active_component_name?: string) { }

  public static root(): SemanticScope {
    return new SemanticScope(null, new Map())
  }

  public enter_loop(): SemanticScope {
    return new SemanticScope(
      this,
      new Map<string, VariableOrigin>([
        ['$it', 'loop-item'],
        ['$index', 'loop-index']
      ])
    )
  }

  public enter_let(names: readonly string[]): SemanticScope {
    return new SemanticScope(this, new Map(names.map(name => [name, 'local-let'])))
  }

  public enter_component(name: string, props: readonly string[]): SemanticScope {
    return new SemanticScope(this, new Map(props.map(prop => [prop, 'property'])), name)
  }

  public resolve(name: string): VariableOrigin {
    let current: SemanticScope | null = this

    while (current) {
      const origin = current._variables.get(name)

      if (origin !== undefined) {
        return origin
      }

      current = current._parent
    }

    return 'global'
  }
}

// [02-01-ANALYSIS]

export const DIRTY_ALL = -1

export type RenderingStrategy = 'SoA' | 'AoS'
export type BoundaryMode = 'container' | 'anchor'

const MAX_SAFE_BITS = 31

class TrieNode {
  public bit = 0
  public subtree_mask = 0
  public readonly children = new Map<string, TrieNode>()
}

export class BitmaskTrie {
  public readonly root = new TrieNode()

  private next_bit = 0

  public register(path: readonly string[]): number {
    if (path.length === 0) {
      return DIRTY_ALL
    }

    let current = this.root

    const visited: TrieNode[] = [current]

    for (const segment of path) {
      let next = current.children.get(segment)

      if (next === undefined) {
        next = new TrieNode()

        current.children.set(segment, next)
      }

      current = next

      visited.push(current)
    }

    if (current.bit === 0) {
      current.bit = 1 << (this.next_bit++ % MAX_SAFE_BITS)
    }

    for (const visit of visited) {
      visit.subtree_mask |= current.bit
    }

    return current.bit
  }

  public get_invalidation_mask(path: readonly string[]): number {
    let current: TrieNode | undefined = this.root

    for (const segment of path) {
      current = current.children.get(segment)

      if (current === undefined) {
        return 0
      }
    }

    return current.subtree_mask
  }
}

export interface DependencyAnalysis {
  readonly trie: BitmaskTrie

  readonly expression_masks: ReadonlyMap<NodeId, number>
}

export interface ComponentBlueprint {
  readonly name: string
  readonly root: HIRNode
}

export interface CallEdge {
  readonly call_node_id: NodeId
  readonly target_name: string
}

export interface CallGraphAnalysis {
  readonly recursive_calls: ReadonlySet<NodeId>
  readonly subroutine_targets: ReadonlySet<string>
  readonly evaluation_order: readonly string[]
}

export interface SubtreeReport {
  readonly is_static: boolean
  readonly is_cloneable: boolean
  readonly has_nested_control_flow: boolean
  readonly combined_mask: number
}

export interface NodeVerdict {
  readonly is_static: boolean
  readonly is_cloneable: boolean
  readonly is_recursive: boolean

  readonly strategy: RenderingStrategy
  readonly boundary: BoundaryMode
  readonly dirty_mask: number
}

export interface SoAMaskAnalysis {
  readonly item_trie: BitmaskTrie
  readonly item_masks: Readonly<Record<string, number>>
  readonly expr_masks: ReadonlyMap<NodeId, number>

  readonly item_expr_masks: WeakMap<ExpressionNode, number>
  readonly ext_expr_masks: WeakMap<ExpressionNode, number>
  readonly external_mask: number
}

// [03-00-DESUGARING]

export interface Hoisting {
  readonly name: string
  readonly initializer: ExpressionNode
}

export interface DesugaredEvent {
  readonly handler: ExpressionNode
  readonly payload?: ExpressionNode
}

export interface StaticElement extends BasicNode<'static-element'> {
  readonly tag: string
  readonly static_attributes: Readonly<Record<string, string>>
  readonly children: readonly DesugaringNode[]
}

export interface DynamicElement extends BasicNode<'dynamic-element'> {
  readonly tag: string
  readonly dynamic_attributes: Readonly<Record<string, ExpressionNode>>
  readonly static_attributes: Readonly<Record<string, string>>
  readonly events: Readonly<Record<string, DesugaredEvent>>
  readonly children: readonly DesugaringNode[]
}

export interface MountCall extends BasicNode<'mount-call'> {
  readonly value: RawExpressionNode
}

export interface StaticText extends BasicNode<'static-text'> {
  readonly value: string
}

export interface DynamicText extends BasicNode<'dynamic-text'> {
  readonly value: ExpressionNode
  readonly dirty_mask: number
}

export interface SoALoop extends BasicNode<'soa-loop'> {
  readonly boundary: BoundaryMode
  readonly source: ExpressionNode
  readonly dirty_mask: number
  readonly body: readonly DesugaringNode[]
}

export interface AoSLoop extends BasicNode<'aos-loop'> {
  readonly boundary: BoundaryMode
  readonly source: ExpressionNode
  readonly dirty_mask: number
  readonly body: readonly DesugaringNode[]
}

export interface BranchBlock extends BasicNode<'branch-block'> {
  readonly boundary: BoundaryMode
  readonly dirty_mask: number
  readonly branches: { readonly condition?: ExpressionNode, readonly body: readonly DesugaringNode[] }[]
}

export interface LocalScope extends BasicNode<'local-scope'> {
  readonly name: string
  readonly initializer: HIRNode
  readonly body: readonly DesugaringNode[]
}

export interface HoistingScope extends BasicNode<'hoisting-scope'> {
  readonly bindings: Hoisting[]
  readonly body: readonly DesugaringNode[]
}

export interface SubroutineCall extends BasicNode<'subroutine-call'> {
  readonly target: string
  readonly arguments: Readonly<Record<string, HIRNode>>
}

export interface TargetBoundary extends BasicNode<'target-boundary'> {
  readonly target_id: string
  readonly dirty_mask: number
  readonly body: readonly DesugaringNode[]
  readonly context_expression?: RawExpressionNode
}

export type DesugaringNode =
  | StaticElement
  | DynamicElement
  | StaticText
  | DynamicText
  | SoALoop
  | AoSLoop
  | BranchBlock
  | LocalScope
  | SubroutineCall
  | MountCall
  | HoistingScope
  | TargetBoundary

// [04-00-lowering]

export interface CompilationTables {
  readonly ids: NodeIdGenerator
  readonly components: Map<string, HIRNode>
  readonly helpers: Map<string, HelperEntry>
  readonly desugared_components: Map<string, DesugaringNode>
  readonly scopes: Map<NodeId, SemanticScope>
  readonly semantics: Map<NodeId, Semantics>
  readonly verdicts: Map<NodeId, NodeVerdict>
  readonly bitmask_trie: BitmaskTrie
  readonly lexical_scope: LexicalScope | null
  readonly component_scopes: Map<string, LexicalScope>
  readonly component_defs: Map<string, ComponentEntry>
  readonly soa_masks: ReadonlyMap<NodeId, SoAMaskAnalysis>
  readonly scope_keys: Map<LexicalScope, string>
  readonly patched_roots: Set<string>
  readonly filename: string
}

export interface Phase01Context extends Pick<CompilationTables, 'ids' | 'component_defs' | 'component_scopes' | 'scope_keys' | 'lexical_scope' | 'helpers' | 'components'> {
  visit_single(node: types.Node, context: Phase01Context): HIRNode | HIRNode[]
  visit_many(node: types.Node[], context: Phase01Context): HIRNode[]
}

export interface Phase0200Context extends Pick<CompilationTables, 'ids' | 'component_defs' | 'component_scopes' | 'scope_keys' | 'scopes' | 'lexical_scope' | 'helpers' | 'components' | 'semantics'> {
  readonly scope: SemanticScope
  readonly active_lexical_scope: LexicalScope

  visit_single(node: HIRNode, context: Phase0200Context): HIRNode
  visit_many(node: readonly HIRNode[], context: Phase0200Context): HIRNode[]
}

export interface Phase0201Context extends Pick<CompilationTables, 'ids' | 'component_defs' | 'component_scopes' | 'scope_keys' | 'scopes' | 'bitmask_trie' | 'lexical_scope' | 'helpers' | 'components' | 'semantics' | 'verdicts'> {
  readonly call_graph: CallGraphAnalysis
  readonly dependency_graph: DependencyAnalysis
  readonly blueprints: ReadonlyMap<string, ComponentBlueprint>
}

export interface Phase03Context extends Pick<CompilationTables, 'ids' | 'component_defs' | 'component_scopes' | 'scope_keys' | 'scopes' | 'bitmask_trie' | 'desugared_components' | 'lexical_scope' | 'helpers' | 'components' | 'semantics' | 'verdicts'> {
  visit_single(node: HIRNode, context: Phase03Context): DesugaringNode
  visit_many(node: readonly HIRNode[], context: Phase03Context): DesugaringNode[]
}

export interface Phase0301Context extends Pick<CompilationTables, 'ids' | 'filename' | 'component_defs' | 'component_scopes' | 'scope_keys' | 'scopes' | 'bitmask_trie' | 'desugared_components' | 'lexical_scope' | 'helpers' | 'components' | 'semantics' | 'verdicts'> {
  readonly substitutions: Map<string, HIRNode>

  compile(node: types.Node): void
  desugar_single(node: HIRNode): DesugaringNode
  visit_single(node: DesugaringNode, context: Phase0301Context): DesugaringNode
  visit_many(node: readonly DesugaringNode[], context: Phase0301Context): DesugaringNode[]
}

export interface Phase04Context extends CompilationTables {
  readonly program: ProgramBuilder
  readonly subprogram: SubProgramBuilder
  readonly parent_reg: RegId | null

  readonly desugar_single: (node: HIRNode) => DesugaringNode
}

export { RegId, ProgramBuilder, SubProgramBuilder }

// [combinators]

export type Step<In, Out, Ctx = unknown> = (input: In, ctx: Ctx) => Out | null

export const choice = <In, Out, Ctx = unknown>(a: Step<In, Out, Ctx>, b: Step<In, Out, Ctx>): Step<In, Out, Ctx> => {
  return (input, ctx) => {
    const res = a(input, ctx)

    return res !== null ? res : b(input, ctx)
  }
}

export const pipe = <A, B, C, Ctx = unknown>(a: Step<A, B, Ctx>, b: Step<B, C, Ctx>): Step<A, C, Ctx> => {
  return (input, ctx) => {
    const mid = a(input, ctx)

    return mid !== null ? b(mid, ctx) : null
  }
}

export const iterate = <In, Out, Ctx = unknown>(step: Step<In, Out | Out[], Ctx>): Step<readonly In[], Out[], Ctx> => {
  return (items, ctx) => {
    const out: Out[] = []

    for (let i = 0; i < items.length; i++) {
      const result = step(items[i], ctx)

      if (result === null) {
        continue
      }

      if (Array.isArray(result)) {
        for (let j = 0; j < result.length; j++) {
          out.push(result[j])
        }
      } else {
        out.push(result)
      }
    }

    return out
  }
}

export const reduce = <Item, Acc, Ctx = unknown>(init: (ctx: Ctx) => Acc, step: (acc: Acc, item: Item, ctx: Ctx) => Acc): Step<readonly Item[], Acc, Ctx> => {
  return (items, ctx) => {
    let acc = init(ctx)

    for (let i = 0; i < items.length; i++) {
      acc = step(acc, items[i], ctx);
    }

    return acc
  }
}

export const group_adjacent =
  <Item, Ctx = unknown>(spec: {
    starts: (item: Item) => boolean,
    continues: (chain: readonly Item[], next: Item) => boolean,
    build: (chain: Item[], ctx: Ctx) => Item
  }): Step<readonly Item[], Item[], Ctx> => {
    return (items, ctx) => {
      const out: Item[] = []
      let chain: Item[] | null = null

      const flush = () => {
        if (chain !== null) {
          out.push(spec.build(chain, ctx))

          chain = null
        }
      }

      for (let i = 0; i < items.length; i++) {
        const item = items[i]

        if (chain !== null && spec.continues(chain, item)) {
          chain.push(item);
        } else {
          flush()

          if (spec.starts(item)) {
            chain = [item]
          } else {
            out.push(item)
          }
        }
      }

      flush()

      return out
    }
  }

export const guard =
  <In, Narrowed extends In, Ctx = unknown>(predicate: (input: In) => input is Narrowed): Step<In, Narrowed, Ctx> =>
    (input) =>
      predicate(input) ? (input as Narrowed) : null;

// [behavior-tree]

export type BtStatus = 'SUCCESS' | 'FAILURE'

export type BtNode<Ctx> = (ctx: Ctx) => BtStatus

export function bt_selector<Ctx>(...children: readonly BtNode<Ctx>[]): BtNode<Ctx> {
  return (ctx) => {
    for (const child of children) {
      if (child(ctx) === 'SUCCESS') {
        return 'SUCCESS'
      }
    }

    return 'FAILURE'
  }
}

export function bt_sequence<Ctx>(...children: readonly BtNode<Ctx>[]): BtNode<Ctx> {
  return (ctx) => {
    for (const child of children) {
      if (child(ctx) === 'FAILURE') {
        return 'FAILURE'
      }
    }

    return 'SUCCESS'
  }
}

export function bt_leaf<Ctx>(guard: (ctx: Ctx) => boolean, action: (ctx: Ctx) => void): BtNode<Ctx> {
  return (ctx) => {
    if (!guard(ctx)) {
      return 'FAILURE'
    }

    action(ctx)

    return 'SUCCESS'
  }
}
