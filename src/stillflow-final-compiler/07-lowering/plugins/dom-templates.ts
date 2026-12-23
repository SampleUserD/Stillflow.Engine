import { ForFlags, type StaticSubtree } from '@/stillflow-final-compiler/00-core/hir.core'
import type { RegId, TemplateId } from '@/stillflow-final-compiler/00-core/lir.types'
import type { FeaturePlugin } from '../plugin'

const reg = (id: number): string => `_r${id}`
const tpl_var = (uid: number, id: number): string => `__tpl_${uid}_${id}`
const sp_fn = (uid: number, id: number): string => `__sp_${uid}_${id}`

// Список пустых HTML-тегов (void elements), которым не нужен закрывающий тег
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
])

function escape_html_text(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escape_html_attr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

/**
 * Сериализует StaticSubtree в HTML-строку для <template>.
 * Динамический текст {slotPlaceholder} превращается в пробельный Text-узел ' ',
 * чтобы при cloneNode(true) у него существовал реальный объект Text в DOM (node.data = ...).
 */
function serialize_static_subtree(node: StaticSubtree): string {
  let attrs_html = String()

  for (const attr of node.attrs) {
    if (attr.value === false) continue
    if (attr.value === true) {
      attrs_html += ` ${attr.name}`
    } else {
      attrs_html += ` ${attr.name}="${escape_html_attr(attr.value)}"`
    }
  }

  if (VOID_TAGS.has(node.tag.toLowerCase())) {
    return `<${node.tag}${attrs_html}>`
  }

  let inner_html = String()

  for (const child of node.children) {
    if ('text' in child) {
      inner_html += escape_html_text(child.text)
    } else if ('slotPlaceholder' in child) {
      inner_html += '\u00A0' // Гарантирует создание Text node при парсинге <template>
    } else {
      inner_html += serialize_static_subtree(child)
    }
  }

  return `<${node.tag}${attrs_html}>${inner_html}</${node.tag}>`
}

/** Генерирует оптимальную цепочку DOM-навигации с оценкой цены (i + 1) vs (N - i) */
interface NavTrieNode {
  reg_name: string | null
  readonly children: Map<number, NavTrieNode>
}

/**
 * Строит префиксное дерево путей навигации от root_reg и эмитит минимальный набор
 * DOM-переходов (firstChild/nextSibling vs lastChild/previousSibling) с переиспользованием
 * общих промежуточных узлов.
 */
function emit_nav_trie(
  root_reg: RegId,
  tree: StaticSubtree,
  slots: readonly { readonly dst: RegId; readonly path: readonly number[] }[],
  emit_line: (code: string) => void
): void {
  const trie_root: NavTrieNode = { reg_name: reg(root_reg), children: new Map() }

  // 1. Вставляем все пути в префиксное дерево
  for (const item of slots) {
    let cur = trie_root

    for (const idx of item.path) {
      let next = cur.children.get(idx)

      if (!next) {
        next = { reg_name: null, children: new Map() }
        cur.children.set(idx, next)
      }

      cur = next
    }

    cur.reg_name = reg(item.dst)
  }

  let temp_id = 0

  const alloc_temp = () => `_nav_${root_reg}_${temp_id++}`

  // 2. Обходим Trie в глубину и эмитим цепочки от ближайшего закэшированного предка
  const traverse = (
    node: NavTrieNode,
    subtree: StaticSubtree,
    base_reg: string,
    pending_steps: Array<{ readonly index: number; readonly sibling_count: number }>
  ): void => {
    // Если это целевой слот или развилка (>= 2 потомков) — материализуем узел в переменную
    const is_fork = node !== trie_root && node.children.size > 1

    let next_base = base_reg
    let next_pending = pending_steps

    if (node.reg_name !== null || is_fork) {
      const var_name = node.reg_name ?? alloc_temp()
      if (pending_steps.length > 0) {
        const nav_chain = pending_steps
          .map(({ index: i, sibling_count: n }) => {
            const forward_cost = i + 1
            const backward_cost = n - i

            if (forward_cost <= backward_cost) {
              return `.firstChild${'.nextSibling'.repeat(i)}`
            }

            return `.lastChild${'.previousSibling'.repeat(n - 1 - i)}`
          })
          .join(String())
        const declaration = node.reg_name ? String() : 'const '
        emit_line(`${declaration}${var_name} = ${base_reg}${nav_chain};`)
      }
      next_base = var_name
      next_pending = []
    }

    for (const [child_idx, child_node] of node.children) {
      const child_sub = subtree.children[child_idx]
      const next_sub: StaticSubtree =
        child_sub && !('text' in child_sub) && !('slotPlaceholder' in child_sub)
          ? child_sub
          : { tag: String(), attrs: [], children: [] }

      traverse(child_node, next_sub, next_base, [
        ...next_pending,
        { index: child_idx, sibling_count: subtree.children.length },
      ])
    }
  }

  traverse(trie_root, tree, reg(root_reg), [])
}

// Храним метаданные длин уровней для каждого запечённого корня, чтобы NAV знал N на каждом уровне
const SUBTREE_COUNTS = new WeakMap<object, StaticSubtree>()

export const dom_templates_plugin: FeaturePlugin = {
  name: 'dom-templates',
  priority: 20, // Выше control-flow, чтобы перехватывать SoA-циклы и StaticSubtree

  lowering: {
    mount(op, ctx) {
      if (op.kind === 'MountStaticSubtree') {
        const html = serialize_static_subtree(op.tree)
        const template_id: TemplateId = ctx.program.register_template(html)
        const root_reg: RegId = ctx.subprogram.alloc_reg()
        ctx.set_slot_reg(op.root_slot, root_reg)

        const targets = op.inner_slots.map((inner) => {
          const slot_reg = ctx.subprogram.alloc_reg()
          ctx.set_slot_reg(inner.slot, slot_reg)
          return { dst: slot_reg, path: inner.path }
        })

        const mount_op = {
          op: 'CLONE_TEMPLATE' as const,
          dst: root_reg,
          template_id,
          append: op.parent_slot !== null || !op.has_next_sibling,
          parent: op.parent_slot !== null ? reg(ctx.get_slot_reg(op.parent_slot)) : '$parent',
          targets,
        }

        SUBTREE_COUNTS.set(mount_op, op.tree)

        ctx.subprogram.emit_mount(mount_op)

        return true
      }

      if (op.kind === 'MountCollection' && (op.flags & ForFlags.IS_SOA) !== 0) {
        const state_reg = ctx.get_slot_reg(op.anchor_slot)
        const item_sp_id = ctx.lower_subblock(
          'soa-driver',
          op.item_block,
          [op.item, op.index],
          false
        )

        ctx.subprogram.emit_mount({
          op: 'MOUNT_FOR',
          state_reg,
          anchor: null,
          parent: op.parent_slot !== null ? reg(ctx.get_slot_reg(op.parent_slot)) : '$parent',
          flags: op.flags,
          collection_expr_id: ctx.lower_expr(op.collection),
          item_sp_id,
        })

        return true
      }

      return false
    },

    patch(op, ctx) {
      if (op.kind === 'PatchCollection' && (op.flags & ForFlags.IS_SOA) !== 0) {
        const state_reg = ctx.get_slot_reg(op.anchor_slot)
        const item_sp_id = ctx.lower_subblock(
          'soa-driver',
          op.item_block,
          [op.item, op.index],
          false
        )

        ctx.subprogram.emit_patch({
          op: 'PATCH_FOR',
          state_reg,
          anchor: null,
          flags: op.flags,
          parent: op.parent_slot !== null ? reg(ctx.get_slot_reg(op.parent_slot)) : '$parent',
          collection_expr_id: ctx.lower_expr(op.collection),
          item_sp_id,
        })
        return true
      }

      return false
    },
  },

  codegen: {
    mount(op, ctx) {
      if (op.op === 'CLONE_TEMPLATE') {
        const clone_expr = `${tpl_var(ctx.uid, op.template_id)}.content.firstChild.cloneNode(true)`
        ctx.line(`${reg(op.dst)} = ${clone_expr};`)

        if (op.append || !ctx.sp.needs_before) {
          ctx.line(`${op.parent}.appendChild(${reg(op.dst)});`)
        } else {
          ctx.line(`${op.parent}.insertBefore(${reg(op.dst)}, $before);`)
        }

        const tree = SUBTREE_COUNTS.get(op)

        if (tree && op.targets.length > 0) {
          emit_nav_trie(op.dst, tree, op.targets, ctx.line)
        }

        return true
      }

      if (op.op === 'MOUNT_FOR' && (op.flags & ForFlags.IS_SOA) !== 0) {
        const helper = ctx.require_for_helper(op.flags)
        const item_sp = ctx.sp_by_id.get(op.item_sp_id)!
        const captures = item_sp.captured_params
        const driver_expr =
          captures.length === 0
            ? `${sp_fn(ctx.uid, op.item_sp_id)}()`
            : `${sp_fn(ctx.uid, op.item_sp_id)}(${captures.join(', ')})`

        ctx.line(`${reg(op.state_reg)} = ${helper}(null, ${op.parent}, ${ctx.expr(op.collection_expr_id)}, ${driver_expr});`)

        return true
      }

      return false
    },

    patch(op, ctx) {
      if (op.op === 'PATCH_FOR' && (op.flags & ForFlags.IS_SOA) !== 0) {
        const helper = ctx.require_for_helper(op.flags)
        ctx.line(`${helper}(${reg(op.state_reg)}, ${op.parent}, ${ctx.expr(op.collection_expr_id)}, null, _dirty);`)
        return true
      }

      return false
    },
  },
}
