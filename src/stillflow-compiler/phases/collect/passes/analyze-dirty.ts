import type { DirtyKind } from '../types'

const PROP_CHAIN_RE = /^([a-zA-Z_$][\w$]*)((?:\.[a-zA-Z_$][\w$]*)+)$/
const WATCH_VAR_RE = /^variable\(\s*['"]([^'"]+)['"]\s*\)$/

export interface AnalyzedExpression {
  readonly kind: DirtyKind
  readonly root_ref?: string
  readonly field_path?: readonly string[]
  readonly local_var?: string
}

export function analyze_expression_dirty(code: string, active_locals: ReadonlySet<string>): AnalyzedExpression {
  const trimmed = code.trim()

  // 1. Обращение к JSX-переменной из <let it={() => watch($it)} />
  const var_match = trimmed.match(WATCH_VAR_RE)

  if (var_match && active_locals.has(var_match[1])) {
    return {
      kind: 'watch_mask',
      local_var: var_match[1],
    }
  }

  // 2. Прямой доступ к полю объекта ($it.id, $it.label, user.profile.name)
  const prop_match = trimmed.match(PROP_CHAIN_RE)

  if (prop_match) {
    return {
      kind: 'prop_path',
      root_ref: prop_match[1],
      field_path: prop_match[2].slice(1).split('.'),
    }
  }

  // 3. Обычное JS-выражение
  return { kind: 'expr' }
}
