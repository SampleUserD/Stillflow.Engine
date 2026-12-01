import type { AnnotatedNode } from '@/stillflow-compiler/phases/desugaring'
import type { Step } from '@/stillflow-compiler/combinators'

export type DirtyKind = 'expr' | 'prop_path' | 'watch_mask';

export interface DirtyEntry {
  readonly bit: number;
  readonly mask: number;
  readonly kind: DirtyKind;
  readonly expression_id: number;
  readonly code: string;
  readonly root_ref?: string;
  readonly field_path?: readonly string[];
}

export interface CollectedMeta {
  readonly expression_ids: readonly number[];
  readonly node_dirty_mask: number;
  readonly referenced_locals: readonly string[];
  readonly ancestor_components: readonly string[];
  readonly is_recursive_component: boolean;
}

export interface CollectSummary {
  expressions: Array<{ id: number, code: string }>,
  dirty_checks: DirtyEntry[]
}

export interface CollectedBranch {
  readonly condition: string | null;
  readonly refs: readonly string[];
  readonly children: readonly CollectedNode[];
}

export interface CollectedNode {
  readonly annotated: AnnotatedNode;
  readonly collected_meta: CollectedMeta;
  readonly children: readonly CollectedNode[];
  readonly branches?: readonly CollectedBranch[];
}

export interface CollectContext {
  active_locals: ReadonlySet<string>
  ancestor_components: readonly string[]
  intern_expression(code: string): number
  allocate_dirty(code: string, active_locals: ReadonlySet<string>): DirtyEntry
  with_scope(next_locals: ReadonlySet<string>, next_ancestors: readonly string[]): CollectContext
}

export type CollectStep = Step<CollectedNode, CollectedNode, CollectContext>