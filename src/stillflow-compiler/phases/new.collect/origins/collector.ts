import type { Frame } from "@/stillflow-compiler/phases/new.collect/origins/frame"
import { type CollectSummary, type DirtyEntry, type ExpressionId, type DirtyMask, MaskTrie } from "@/stillflow-compiler/phases/new.collect/types"

const JS_KEYWORDS = new Set([
  'true', 'false', 'null', 'undefined',
  'this', 'typeof', 'instanceof', 'new', 'in',
  'String', 'Number', 'Boolean', 'Math', 'JSON', 'Object', 'Array', 'Date',
])

function is_js_keyword(id: string): boolean {
  return JS_KEYWORDS.has(id)
}

export class Collector {
  private static EMPTY_EXPRESSION_MASK = 1
  private static STATIC_MASK = 0
  private static SMI_BIT_LIMIT = 31

  private static FOR_IT_PROPERTIES_RE = /\$it\)*\.([a-zA-Z_$][\w$]*)/g
  private static ARBITRARY_PROPERTY_PATH_RE = /^([a-zA-Z_$][\w$]*)((?:\.[a-zA-Z_$][\w$]*)+)$/
  private static ARBITRARY_PATH_CHAIN_RE = /(?<![\"\'.\w$])([a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*)(?![\"\'\w$])/g

  private readonly _expressions: Array<{ id: ExpressionId, code: string }> = []
  private readonly _expressions_by_code = new Map<string, ExpressionId>()

  private readonly _dirty_checks: DirtyEntry[] = []
  private readonly _bit_by_ref = new Map<string, DirtyMask>()

  private readonly _for_items_masks = new Map<number, Record<string, DirtyMask>>()
  private readonly _trie = new MaskTrie()

  private _next_bit: number = 0

  private allocate_bit(ref_key: string): DirtyMask {
    let bit = this._bit_by_ref.get(ref_key)

    if (bit === undefined) {
      bit = 1 << (this._next_bit % (Collector.SMI_BIT_LIMIT - 1))

      this._next_bit++
      this._bit_by_ref.set(ref_key, bit)
    }

    return bit
  }

  private compute_mask(code: string, expression_id: ExpressionId, scope: Frame): DirtyMask {
    const stripped_code = code.replace(/[()\s]/g, String())
    const property_match = stripped_code.match(Collector.ARBITRARY_PROPERTY_PATH_RE)

    if (property_match) {
      const root_ref = property_match[1]
      const field_path = property_match[2].slice(1).split('.')
      const segments = [root_ref, ...field_path]

      if (scope.locals.has(root_ref)) {
        const mask = this.allocate_bit(`${root_ref}.${field_path.join('.')}`)

        this._dirty_checks.push({
          type: 'property',
          kind: 'property_path',
          expression_id,
          field_path,
          root_ref,
          code,
          bit: mask,
          mask: mask
        })

        return mask
      }

      const { leaf_bit, combined_mask } = this._trie.resolve_path_mask(segments, key => this.allocate_bit(key))

      this._dirty_checks.push({
        type: 'property',
        kind: 'property_path',
        expression_id,
        field_path,
        root_ref,
        code,
        bit: leaf_bit,
        mask: combined_mask
      })

      return combined_mask
    }

    let combined_mask = Collector.STATIC_MASK
    const refs = code.matchAll(Collector.ARBITRARY_PATH_CHAIN_RE)
    const seen = new Set<string>()

    for (const ref of refs) {
      const full_path = ref[1]
      const segments = full_path.split('.')
      const root_name = segments[0]

      if (seen.has(full_path) || is_js_keyword(root_name)) {
        continue
      }

      if (scope.locals.has(root_name)) {
        combined_mask |= this.allocate_bit(full_path)

        continue
      }

      seen.add(full_path)

      combined_mask |= this._trie.resolve_path_mask(segments, key => this.allocate_bit(key)).combined_mask
    }

    this._dirty_checks.push({
      type: 'base',
      bit: combined_mask,
      mask: combined_mask,
      kind: 'expression',
      code,
      expression_id,
    })

    return combined_mask
  }

  public register(code: string, scope: Frame): { id: ExpressionId, mask: DirtyMask } {
    const normalized_code = code.trim()

    let id = this._expressions_by_code.get(normalized_code)

    if (id === undefined) {
      id = this._expressions.length

      this._expressions.push({ id, code: normalized_code })
      this._expressions_by_code.set(normalized_code, id)
    }

    const mask = this.compute_mask(normalized_code, id, scope)

    return { id, mask }
  }

  public record_for_item_usage(for_node_id: number, code: string, mask: DirtyMask): void {
    if (mask === Collector.STATIC_MASK) {
      return
    }

    let bucket = this._for_items_masks.get(for_node_id)

    if (bucket === undefined) {
      bucket = {}

      this._for_items_masks.set(for_node_id, bucket)
    }

    for (const match of code.matchAll(Collector.FOR_IT_PROPERTIES_RE)) {
      const field = match[1]
      bucket[field] = (bucket[field] || 0) | mask
    }
  }

  public create_summary(): CollectSummary {
    return {
      expressions: this._expressions,
      dirty_checks: this._dirty_checks,
      for_items_masks: this._for_items_masks
    }
  }
}