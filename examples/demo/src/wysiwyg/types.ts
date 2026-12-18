import { collections } from '@stillflow/engine'

export type BlockKind = 'heading' | 'paragraph' | 'todo' | 'code' | 'counter'

export interface SerializedBlock {
  kind: BlockKind
  text?: string
  done?: boolean
  count?: number
}

export interface EditorBlock {
  uid: number
  kind: BlockKind
  mount: (parent: HTMLElement, before: Node | null) => () => void
  focus: () => void
  snapshot: () => SerializedBlock
}

export type BlockFactory = (uid: number, data: SerializedBlock, store: EditorStore) => EditorBlock

export interface EditorStore {
  readonly blocks: collections.Flushable<EditorBlock>
  readonly registry: Map<number, EditorBlock>
  readonly undo_stack: SerializedBlock[][]
  readonly state: Map<string, any>
  next_uid: number
  factory: BlockFactory
  update: () => void
}

