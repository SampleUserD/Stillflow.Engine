import { describe, it, expect } from 'vitest'
// Подставь свои актуальные импорты компилятора и рантайма Stillflow:
import { collect_file_components } from "../../src/stillflow-plugins/plugin.module.collect-components"
import { new_target_dom } from "../../src/stillflow-new-compiler/dom.target"
import { __mount_if, __patch_if, __mount_if_exclusive, __patch_if_exclusive, __mount_for, __mount_for_exclusive, __patch_for, __patch_for_exclusive, __delegate, __delegate_list, __unmount_if, __unmount_for } from "../../src/stillflow-runtime/blocks"
import { generate, parseSync } from '@babel/core'
import { collections } from '@/index'

function compileSnippet(source: string) {
  const ast = parseSync(source, {
    filename: "mount-test.tsx",
    parserOpts: { plugins: ["typescript", "jsx"] },
  })!

  const collected = collect_file_components(ast, "mount-test.tsx")

  const factories: Array<{ name: string; code: string }> = []
  const moduleChunks: string[] = []

  for (const stmt of ast.program.body) {
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations) {
        if (
          decl.id.type === "Identifier" &&
          decl.init?.type === "CallExpression" &&
          decl.init.callee.type === "Identifier" &&
          decl.init.callee.name === "$"
        ) {
          const jsxNode = decl.init.arguments[0] as any
          const compiled = new_target_dom.main(jsxNode, {
            scope: collected.root_scope,
            helpers: collected.local_helpers,
            components: collected.locals,
            imports: new Set(),
            compile: () => { },
            uid: factories.length + 1,
            targets: {},
            is_root: true,
            append_module() { },
            patched_roots: new Set(),
            filename: String()
          })

          const cleanMod = compiled.module
            .map((s) => generate(s).code)
            .join("\n")
            .replace(/^import\s+.*?;?\s*$/gm, "")

          moduleChunks.push(cleanMod)
          const bodyCode = compiled.body.map((s) => generate(s).code).join("\n")

          factories.push({
            name: decl.id.name,
            code: `var ${decl.id.name} = ($parent, $before = null) => {\n${bodyCode}\n};`,
          })
        }
      }
    }
  }

  return { moduleCode: moduleChunks.join("\n"), factoriesCode: factories.map((f) => f.code).join("\n") }
}

// 1. Быстрый детерминированный PRNG по seed
function createRng(seed: number) {
  let s = seed >>> 0
  const next = () => {
    s += 0x6d2b79f5
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (min: number, max: number) => Math.floor(next() * (max - min + 1)) + min,
    bool: (p = 0.5) => next() < p,
    pick: <T>(arr: T[]): T => arr[Math.floor(next() * arr.length)],
  }
}

type Rng = ReturnType<typeof createRng>

interface FuzzState {
  flagA: boolean
  flagB: boolean
  count: number
  label: string
  treeDepth: number
  treeOpen: boolean
  treeTitle: string
  items: collections.Flushable<{ id: number; text: string; active: boolean }>
  numbers: collections.Flushable<number>
}

function createInitialState(rng: Rng): FuzzState {
  const makeItems = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      text: `item_${rng.int(1, 99)}`,
      active: rng.bool(),
    }))

  const items = makeItems(rng.int(0, 6))
  const numbers = Array.from({ length: rng.int(0, 5) }, () => rng.int(1, 100))

  const collection = collections.Flushable.fenwick<any>(items.length)
  const numbers_collection = collections.Flushable.fenwick<number>(numbers.length)

  collection.attach(items)
  numbers_collection.attach(numbers)

  return {
    flagA: rng.bool(),
    flagB: rng.bool(),
    count: rng.int(0, 50),
    label: `lbl_${rng.int(1, 99)}`,
    treeDepth: rng.int(0, 3),
    treeOpen: rng.bool(),
    treeTitle: `node_${rng.int(1, 99)}`,
    items: collection,
    numbers: numbers_collection,
  }
}

function cloneState(st: FuzzState): FuzzState {
  const new_items = collections.Flushable.fenwick<any>(st.items.size)
  const new_numbers = collections.Flushable.fenwick<number>(st.numbers.size)

  st.items.for_each(item => new_items.add({ ...item }))
  st.numbers.for_each(number => new_numbers.add(number))

  return {
    flagA: st.flagA,
    flagB: st.flagB,
    count: st.count,
    label: st.label,
    treeDepth: st.treeDepth,
    treeOpen: st.treeOpen,
    treeTitle: st.treeTitle,
    items: new_items,
    numbers: new_numbers,
  }
}

// 2. Генератор случайного TSX-дерева по seed
function generateRandomTsx(rng: Rng): string {
  let uid = 0
  let usedItemsLoop = false
  let usedRecursion = false
  let usedNumbersLoop = false
  const tags = ['div', 'span', 'section']

  function genExpr(): string {
    return rng.pick([
      'state.label',
      'String(state.count)',
      'state.flagA ? "yes" : "no"',
      '`${state.label}-${state.count}`',
    ])
  }

  function genCond(): string {
    return rng.pick([
      'state.flagA',
      'state.flagB',
      'state.flagA && !state.flagB',
      'state.count > 25',
      'state.items.length > 0',
    ])
  }

  function genNode(depth: number, inLoop: boolean): string {
    const id = ++uid
    const kind =
      depth >= 3
        ? rng.pick(['static', 'text', 'attr'])
        : rng.pick(['static', 'text', 'attr', 'if', 'for', 'let', 'insert', 'recursive'])

    const tag = rng.pick(tags)

    if (kind === 'recursive') {
      if (!inLoop && !usedRecursion) {
        usedRecursion = true
        return `<TreeNode props={state} />`
      }
      return `<${tag} data-id="${id}">{${genExpr()}}</${tag}>`
    }

    if (kind === 'static') {
      return `<${tag} data-id="${id}">static_${id}</${tag}>`
    }

    if (kind === 'text') {
      const expr = inLoop && rng.bool(0.6) ? '$it.text' : genExpr()
      return `<${tag} data-id="${id}">{${expr}}</${tag}>`
    }

    if (kind === 'attr') {
      const cls =
        inLoop && rng.bool(0.5)
          ? '$it.active ? "on" : "off"'
          : 'state.flagA ? "a" : "b"'
      const txt = inLoop && rng.bool(0.5) ? '$it.text' : genExpr()
      return `<${tag} data-id="${id}" class={${cls}}>{${txt}}</${tag}>`
    }

    if (kind === 'let') {
      const varName = `local_${id}`
      const child = genNode(depth + 1, inLoop)
      return `<let ${varName}={state.count + ${id}}><${tag} data-let={${varName}}>${child}</${tag}></let>`
    }

    if (kind === 'insert') {
      const expr = inLoop && rng.bool(0.5) ? '$it.text' : genExpr()
      return `<${tag} data-id="${id}">{${expr}}</${tag}>`
    }

    if (kind === 'if') {
      const cond = inLoop && rng.bool(0.4) ? '$it.active' : genCond()
      const thenBranch = genNode(depth + 1, inLoop)
      if (rng.bool(0.5)) {
        const elseBranch = genNode(depth + 1, inLoop)
        // <else> идёт соседом сразу после </if>, а не внутри!
        return `<if when={${cond}}>${thenBranch}</if><else>${elseBranch}</else>`
      }
      return `<if when={${cond}}>${thenBranch}</if>`
    }

    if (kind === 'for') {
      if (!inLoop && !usedItemsLoop && rng.bool(0.75)) {
        usedItemsLoop = true
        const multiNode = rng.bool(0.4)
        const body = multiNode
          ? `<span class={$it.active ? "act" : ""}>{$it.text}</span><b>{$index}</b>`
          : genNode(depth + 1, true)
        return `<for select={state.items}>${body}</for>`
      } else if (!usedNumbersLoop && !inLoop) {
        usedNumbersLoop = true
        return `<for select={state.numbers}><i>{$it}:{$index}</i></for>`
      } else {
        const expr = inLoop && rng.bool(0.6) ? '$it.text' : genExpr()
        return `<${tag} data-id="${id}">{${expr}}</${tag}>`
      }
    }

    return `<div data-id="${id}" />`
  }

  const children = Array.from({ length: rng.int(1, 4) }, () => genNode(0, false)).join('\n      ')

  const treeComp = rng.bool(0.5)
    ? `
    const TreeNode = (props) => (
      <div class={props.treeOpen ? "tree-open" : "tree-closed"} data-depth={String(props.treeDepth)}>
        <span>{props.treeTitle}:{String(props.treeDepth)}</span>
        <if when={props.treeOpen && props.treeDepth > 0}>
          <TreeNode props={{ treeDepth: props.treeDepth - 1, treeOpen: props.treeOpen, treeTitle: props.treeTitle }} />
        </if>
      </div>
    )
    `
    : `
    const TreeNode = (props) => (
      <section class="tree-node">
        <let nextDepth={props.treeDepth - 1}>
          <b>{props.treeTitle}</b>
          <if when={props.treeDepth > 0}>
            <TreeNode props={{ treeDepth: nextDepth, title: props.treeTitle, open: !props.treeOpen }} />
          </if><else>
            <i>leaf</i>
          </else>
        </let>
      </section>
    )
    `

  return `
    ${treeComp}
    const App = (state) => (
      <div class="fuzz-root">
        ${children}
      </div>
    )
    const root = $(<App state={state} />)
  `
}

// 3. Генератор случайных мутаций состояния
function mutateState(state: FuzzState, rng: Rng, step: number): string {
  const op = rng.int(0, 7)
  switch (op) {
    case 0:
      state.flagA = !state.flagA
      return `toggle flagA -> ${state.flagA}`
    case 1:
      state.flagB = !state.flagB
      return `toggle flagB -> ${state.flagB}`
    case 2:
      state.count = rng.int(0, 50)
      return `set count -> ${state.count}`
    case 3:
      state.label = `lbl_${step}_${rng.int(1, 99)}`
      return `set label -> ${state.label}`
    case 4: {
      // Мутация элемента внутри списка (проверка dirty_mask в SoA/AoS)
      if (state.items.size > 0) {
        const idx = rng.int(0, state.items.size - 1)

        state.items.mutate(idx, (it) => { it.text = `upd_${step}`; it.active = !it.active; })

        return `update items[${idx}]`
      }
      state.items.add({ id: 100 + step, text: `new_${step}`, active: true })
      return `push item`
    }
    case 5: {
      // Вставка или удаление в произвольную позицию списка
      if (state.items.size > 0 && rng.bool(0.5)) {
        const idx = rng.int(0, state.items.size - 1)
        state.items.remove(idx)
        return `splice remove items[${idx}]`
      } else {
        const idx = rng.int(0, state.items.size)
        state.items.insert(idx, { id: 100 + step, text: `ins_${step}`, active: rng.bool() })
        return `splice insert items[${idx}]`
      }
    }
    case 6: {
      // Swap двух элементов списка
      if (state.items.size >= 2) {
        const i = rng.int(0, state.items.size - 1)
        const j = rng.int(0, state.items.size - 1)

        state.items.swap(i, j)

        return `swap items[${i}] <-> items[${j}]`
      }
      state.numbers.add(step)
      return `push number`
    }
    case 7:
      state.treeDepth = rng.int(0, 3)
      return `set treeDepth -> ${state.treeDepth}`
    case 8: {
      state.treeOpen = !state.treeOpen
      state.treeTitle = `node_${step}_${rng.int(1, 99)}`
      return `toggle treeOpen -> ${state.treeOpen}, title -> ${state.treeTitle}`
    }
    default: {
      // Полная замена или очистка списка
      if (rng.bool(0.4)) {
        state.items.clear()
        return `clear items`
      }

      const numbers = Array.from({ length: rng.int(0, 5) }, (_, k) => step * 10 + k)

      state.numbers.clear()
      state.numbers.attach(numbers)

      return `replace numbers`
    }
  }
}

// 4. Компиляция и запуск одного seed (без expect внутри!)
function runFuzzSeed(seed: number, mutationsCount = 25) {
  const rng = createRng(seed)
  const tsxSource = generateRandomTsx(rng)

  let compiledCode = ''

  try {
    const snippet = compileSnippet(tsxSource)

    // Адаптируй вызов под сигнатуру твоего compile()
    compiledCode = `${snippet.moduleCode}\n${snippet.factoriesCode}\nreturn root;`
  } catch (err: any) {
    throw new Error(`[Seed ${seed}] Compiler crash: ${err?.message}\nTSX:\n${tsxSource}`)
  }

  const runtime: any = {}

  runtime.__unmount_for = __unmount_for
  runtime.__unmount_if = __unmount_if
  runtime.__mount_if = __mount_if
  runtime.__patch_if = __patch_if
  runtime.__mount_if_exclusive = __mount_if_exclusive
  runtime.__patch_if_exclusive = __patch_if_exclusive
  runtime.__mount_for = __mount_for
  runtime.__patch_for = __patch_for
  runtime.__mount_for_exclusive = __mount_for_exclusive
  runtime.__patch_for_exclusive = __patch_for_exclusive
  runtime.__delegate = __delegate
  runtime.__delegate_list = __delegate_list

  const runtimeKeys = Object.keys(runtime)

  let factory: (runtime: any, initialState: FuzzState) => (parent: Element) => any
  try {
    const wrapper = new Function(
      'runtime',
      'state',
      `const { ${runtimeKeys.join(', ')} } = runtime;\n${compiledCode}`
    )
    factory = wrapper as any
  } catch (err: any) {
    throw new Error(
      `[Seed ${seed}] Invalid JS syntax generated: ${err?.message}\nTSX:\n${tsxSource}\nJS:\n${compiledCode}`
    )
  }

  try {
    const state = createInitialState(rng)
    const liveContainer = document.createElement('div')
    const instance = factory(runtime, state)(liveContainer)

    // Хелпер эталонного рендера с нуля на текущем state
    const renderFresh = (snapshot: FuzzState): string => {
      const freshContainer = document.createElement('div')
      const freshInst = factory(runtime, snapshot)(freshContainer)
      const html = freshContainer.innerHTML
      freshInst?.unmount?.()
      return html
    }

    // Проверка 1: начальный рендер совпадает сам с собой
    const initialFresh = renderFresh(cloneState(state))
    if (liveContainer.innerHTML !== initialFresh) {
      throw new Error(
        `[Seed ${seed}] Initial render mismatch!\nLive:  ${liveContainer.innerHTML}\nFresh: ${initialFresh}\nTSX:\n${tsxSource}`
      )
    }

    const normalizeHtml = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '')

    // Проверка 2: серия случайных мутаций (без expect в цикле!)
    for (let step = 1; step <= mutationsCount; step++) {
      const actionDesc = mutateState(state, rng, step)
      // Вызов корневого патча ($root / $self в зависимости от возвращаемого инстанса)
      if (typeof instance === 'function') {
        instance()
      } else if (instance?.update) {
        instance.update()
      }

      const expectedHtml = renderFresh(cloneState(state))
      if (normalizeHtml(liveContainer.innerHTML) !== normalizeHtml(expectedHtml)) {
        throw new Error(
          `[Seed ${seed}] Mismatch at step ${step} (${actionDesc})!\n` +
          `Live DOM:  ${liveContainer.innerHTML}\n` +
          `Fresh DOM: ${expectedHtml}\n` +
          `TSX:\n${tsxSource}\n` +
          `Compiled JS:\n${compiledCode}`
        )
      }
    }

    // Проверка 3: чистое размонтирование (не осталось забытых узлов)
    instance?.unmount?.()
    if (liveContainer.innerHTML !== '') {
      throw new Error(
        `[Seed ${seed}] Unmount leak! Remaining HTML: ${liveContainer.innerHTML}\nTSX:\n${tsxSource}`
      )
    }
  } catch (err: any) {
    throw new Error(
      `[Seed ${seed}] Runtime failure: ${err?.stack || err?.message}\n` +
      `TSX:\n${tsxSource}\n` +
      `Compiled JS:\n${compiledCode}`
    )
  }
}

describe('Stillflow Component Differential Fuzzer', () => {
  it('passes 1000 random TSX component seeds with 25 mutations each', () => {
    const TOTAL_SEEDS = 1000
    for (let seed = 1; seed <= TOTAL_SEEDS; seed++) {
      runFuzzSeed(seed, 25)
    }
    // Ровно один expect на весь прогон — нулевой оверхед Vitest!
    expect(true).toBe(true)
  }, 60_000)
})
