import type { CollectStep } from '../types'

const VAR_CALL_RE = /\bvariable\(\s*['"]([^'"]+)['"]\s*\)/g

function extract_referenced_locals(code: string, active_locals: ReadonlySet<string>): string[] {
  const found: string[] = []

  let match: RegExpExecArray | null

  VAR_CALL_RE.lastIndex = 0

  while ((match = VAR_CALL_RE.exec(code)) !== null) {
    if (active_locals.has(match[1]) && !found.includes(match[1])) {
      found.push(match[1])
    }
  }

  return found
}

export const collect_node_refs_pass: CollectStep = (wrapper, ctx) => {
  const expr_ids: number[] = []
  const referenced_locals = new Set<string>()
  let node_dirty_mask = 0

  const track_expression = (code: string) => {
    const entry = ctx.allocate_dirty(code, ctx.active_locals)

    expr_ids.push(entry.expression_id)

    node_dirty_mask |= entry.mask

    for (const loc of extract_referenced_locals(code, ctx.active_locals)) {
      referenced_locals.add(loc)
    }
  }

  // 1. Динамический текст или выражение в теле шаблона
  if (wrapper.annotated.node.kind === 'DynamicText') {
    track_expression(wrapper.annotated.node.value.code)
  } else if (wrapper.annotated.node.kind === 'Expression') {
    track_expression(wrapper.annotated.node.code)
  }

  // 2. Динамические атрибуты / пропсы
  for (const attr of wrapper.annotated.desugar_meta.clean_attributes) {
    if (attr.type === 'expression' || attr.type === 'spread') {
      track_expression(attr.code)
    }
  }

  // 3. Цикл <for select={...}>
  if (wrapper.annotated.desugar_meta.for_specs !== undefined) {
    track_expression(wrapper.annotated.desugar_meta.for_specs.select_code)
  }

  // 4. Ветки <if> / <elif>
  if (wrapper.annotated.desugar_meta.branches) {
    for (const br of wrapper.annotated.desugar_meta.branches) {
      if (br.condition !== null) {
        track_expression(br.condition)
      }
    }
  }

  // 5. События sf:* (регистрируем выражение обработчика без dirty-бита)
  for (const ev of wrapper.annotated.desugar_meta.events) {
    expr_ids.push(ctx.intern_expression(ev.handler))

    for (const loc of extract_referenced_locals(ev.handler, ctx.active_locals)) {
      referenced_locals.add(loc)
    }
  }

  return {
    ...wrapper,
    collected_meta: {
      ...wrapper.collected_meta,
      expr_ids,
      node_dirty_mask,
      referenced_locals: Array.from(referenced_locals),
    }
  }
}
