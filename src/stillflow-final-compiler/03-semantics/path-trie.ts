import type { SymbolId } from '@/stillflow-final-compiler/00-core/ids'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'

/** Цепочка доступа к свойству: [корневой SymbolId, 'propA', 'propB', ...] */
export type AccessPath = readonly [SymbolId, ...string[]]

export class PathTrieNode {
  public own_bit = 0
  public readonly children = new Map<string, PathTrieNode>()
}

export class ReactivePathTrie {
  private readonly _roots = new Map<SymbolId, PathTrieNode>()
  private _next_bit = 0

  /** Клонирует поддерево путей с old_sym на new_sym при повторном инлайнинге компонента */
  public clone_symbol_tree(old_sym: SymbolId, new_sym: SymbolId): void {
    const src = this._roots.get(old_sym)

    if (!src) {
      return
    }

    const copy_node = (node: PathTrieNode): PathTrieNode => {
      const cloned = new PathTrieNode()
      cloned.own_bit = node.own_bit

      for (const [seg, child] of node.children) {
        cloned.children.set(seg, copy_node(child))
      }

      return cloned
    }

    this._roots.set(new_sym, copy_node(src))
  }


  /** Выделяет (или возвращает существующий) бит для конкретного мутируемого пути в $patch */
  public allocate_mutation_bit(path: AccessPath): number | Error {
    const [root_sym, ...segments] = path
    let node = this._roots.get(root_sym)

    if (!node) {
      node = new PathTrieNode()
      this._roots.set(root_sym, node)
    }

    for (const seg of segments) {
      let child = node.children.get(seg)

      if (!child) {
        child = new PathTrieNode()
        node.children.set(seg, child)
      }

      node = child
    }

    if (node.own_bit === 0) {
      node.own_bit = 1 << (this._next_bit++ % 31)
    }

    return node.own_bit
  }

  /**
   * Вычисляет итоговую маску чтения для пути (например, user.profile.name):
   * объединяет побитовым OR биты самого узла и ВСЕХ его предков (user | user.profile | user.profile.name).
   */
  public resolve_read_mask(path: AccessPath): number {
    const [root_sym, ...segments] = path
    let node = this._roots.get(root_sym)

    if (!node) {
      return 0
    }

    let mask = node.own_bit

    for (const seg of segments) {
      const child = node.children.get(seg)

      if (!child) {
        break
      }

      node = child
      mask |= node.own_bit
    }

    return mask
  }
}

/**
 * Извлекает статический префикс пути из ExpressionIR:
 * user.profile.name -> [SymbolId(user), 'profile', 'name']
 * user.items[i].title -> [SymbolId(user), 'items'] (останавливается на динамическом индексе)
 */
export function extract_access_path(expr: ExpressionIR): AccessPath | null {
  const segments: string[] = []
  let current: ExpressionIR = expr

  while (current.kind === 'member') {
    if (!current.computed && typeof current.property === 'string') {
      segments.unshift(current.property)
      current = current.object
    } else if (current.computed && typeof current.property === 'object' && current.property.kind === 'literal' && (typeof current.property.value === 'string' || typeof current.property.value === 'number')) {
      segments.unshift(String(current.property.value))
      current = current.object
    } else {
      // Встретился динамический ключ a[i] — сбрасываем накопленный хвост и поднимаемся к корню
      segments.length = 0
      current = current.object
    }
  }

  if (current.kind === 'symbol-ref') {
    return [current.id, ...segments]
  }

  return null
}
