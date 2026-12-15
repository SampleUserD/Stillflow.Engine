import { describe, it, expect } from 'vitest'
import { parseExpression } from '@babel/parser'
import { HIRNode, NodeIdGenerator, SemanticScope } from '@/stillflow-new-compiler/00-00-shared'
import { convert } from '@/stillflow-new-compiler/01-00-conversion'
import { process_semantics } from '@/stillflow-new-compiler/02-00-semantics'
import { analyze } from '@/stillflow-new-compiler/02-01-analysis'
import { desugar } from '@/stillflow-new-compiler/03-00-desugaring'
import { inline_components } from '@/stillflow-new-compiler/03-01-inlining'
import { lower_to_program } from '@/stillflow-new-compiler/04-00-lowering'
import { generate_dom_code } from '@/stillflow-new-compiler/05-00-codegen'

function compile_jsx_e2e(entry_name: string, components_jsx: Record<string, { params: string[]; jsx: string }>) {
  const ids = new NodeIdGenerator()
  const raw_components = new Map<string, any>()

  for (const [name, def] of Object.entries(components_jsx)) {
    raw_components.set(name, {
      name,
      params: def.params,
      body: parseExpression(def.jsx, { plugins: ['jsx', 'typescript'] }),
    })
  }

  const entry_def = raw_components.get(entry_name)!
  const hir_root = convert(entry_def.body, ids, {
    helpers: new Map(),
    lexical_scope: {
      parent: null,
      helpers: new Map(),
      components: new Map()
    }
  })
  const p1 = hir_root.context

  // 02-00 -> 02-01
  p1.components.set(entry_name, hir_root.node as HIRNode)

  for (const [name, def] of raw_components) {
    if (name !== entry_name) {
      const component = convert(def.body, ids, {
        helpers: new Map(),
        lexical_scope: {
          parent: null,
          components: new Map(),
          helpers: new Map()
        }
      })

      p1.components.set(name, component.node as HIRNode)
    }
  }

  const p20 = process_semantics(p1, hir_root.node as HIRNode, SemanticScope.root().enter_component(entry_name, entry_def.params))

  const p21 = analyze(p20, entry_name)

  // 03-00 -> 03-01 -> 04-00 -> 05-00
  const desugar_single = (node: any) => desugar(p21, node).node
  const desugared_root = desugar(p21, hir_root.node as HIRNode)
  const inlined_root = inline_components(desugared_root.node, desugared_root.context, { desugar_single, compile: () => { } })
  const program = lower_to_program(inlined_root, { ...desugared_root.context, desugar_single })

  return { program, code: generate_dom_code(program) }
}

describe('Stillflow Nanopass Compiler E2E', () => {
  it('compiles static blueprint, bitmask guards, loops, and recursive components', () => {
    const { program, code } = compile_jsx_e2e('Category', {
      Category: {
        params: ['it'],
        jsx: `<div class="category">
          <strong>{it.title}</strong>
          <for select={it.groups}>
            <Category it={$it} />
          </for>
        </div>`,
      },
    })

    // 1. Запечённый шаблон зарегистрирован на уровне модуля
    expect(program.templates.length).toBeGreaterThan(0)
    expect(code.templates_init).toContain('document.createElement("template")')

    // 2. Рекурсивный компонент скомпилирован в отдельную __sp_ подпрограмму без бесконечного цикла
    expect(program.subprograms.some((sp) => sp.kind === 'recursive_component')).toBe(true)
    expect(code.body).toContain('__sp_')

    // 3. В теле присутствуют проверка битовой маски и возврат patch-функции
    expect(code.body).toContain('if (_dirty &')
    expect(code.body).toContain('(_dirty = -1) =>')
  })

  it('compiles <if>/<elif>/<else> branches in exclusive and anchored boundary modes', () => {
    const { program, code } = compile_jsx_e2e('StatusView', {
      StatusView: {
        params: ['state'],
        jsx: `<div>
          <span class="header">{state.title}</span>
          <if when={state.status === "loading"}>
            <p>Loading...</p>
          </if>
          <elif when={state.status === "error"}>
            <p class="err">{state.message}</p>
          </elif>
          <else>
            <span>Ready!</span>
          </else>
        </div>`,
      },
    })

    // 1. Ветвление скомпилировано в 3 отдельные подпрограммы (if, elif, else)
    const branch_sps = program.subprograms.filter((sp) => sp.kind === 'if_branch')
    expect(branch_sps).toHaveLength(3)

    // 2. Из-за соседнего <span class="header"> выбран режим anchored с комментарием-якорем
    expect(code.body).toContain('__mount_if(')
  })
})
