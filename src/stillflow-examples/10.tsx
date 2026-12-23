import { runtime, collections } from "@stillflow/engine"

const { $ref } = runtime

type BlockKind = "heading" | "paragraph" | "todo" | "code" | "counter"

interface SerializedBlock {
  kind: BlockKind
  text?: string
  done?: boolean
  count?: number
}

interface EditorBlock {
  uid: number
  kind: BlockKind
  mount: (parent: Node, before: Node | null) => () => void
  focus: () => void
  snapshot: () => SerializedBlock
}

let next_uid = 1
const blocks = collections.Flushable.fenwick<EditorBlock>()
const undo_stack: SerializedBlock[][] = []
let status_text = "Готов к работе · 4 блока"

// 1. Вспомогательные функции работы со списком (объявляются до фабрик, но не вызывают их напрямую)
function find_logical_index(uid: number): number {
  let found = -1
  blocks.for_each((b, logical_idx) => {
    if (b.uid === uid) found = logical_idx
  })
  return found
}

function save_snapshot(): void {
  undo_stack.push(blocks.serialize((b) => b.snapshot()))
}

// Фабрика диспетчеризуется через переменную, чтобы разорвать граф для expand_helper
let build_block: (data: SerializedBlock) => EditorBlock

function insert_after_uid(uid: number, data: SerializedBlock): void {
  save_snapshot()
  const idx = find_logical_index(uid)
  const target_idx = idx === -1 ? blocks.size : idx + 1
  const block = build_block(data)

  blocks.insert(target_idx, block)
  status_text = `Вставлен блок (${data.kind}) на позицию #${target_idx} · Всего: ${blocks.size}`
  $root()

  queueMicrotask(() => block.focus())
}

function replace_block_at(uid: number, data: SerializedBlock): void {
  save_snapshot()
  const idx = find_logical_index(uid)
  if (idx === -1) return

  const next_block = build_block(data)
  blocks.remove(idx)
  blocks.insert(idx, next_block)
  status_text = `Блок #${idx} преобразован в ${data.kind}`
  $root()

  queueMicrotask(() => next_block.focus())
}

function remove_block_by_uid(uid: number): void {
  if (blocks.size <= 1) return
  save_snapshot()
  const idx = find_logical_index(uid)
  if (idx === -1) return

  const prev_block = idx > 0 ? blocks.at(idx - 1) : null
  blocks.remove(idx)
  status_text = `Удалён блок #${idx} · Всего: ${blocks.size}`
  $root()

  queueMicrotask(() => prev_block?.focus())
}

function move_block_by_uid(uid: number, delta: -1 | 1): void {
  const idx = find_logical_index(uid)
  const target = idx + delta
  if (idx === -1 || target < 0 || target >= blocks.size) return

  save_snapshot()
  blocks.swap(idx, target)
  status_text = `Перемещён блок #${idx} ↔ #${target}`

  $root()
}

// 2. Изолированные фабрики компонентов-блоков

const make_counter_block = (uid: number, initial_count: number): EditorBlock => {
  let count = initial_count

  const move_up = () => move_block_by_uid(uid, -1)
  const move_down = () => move_block_by_uid(uid, 1)
  const remove_me = () => remove_block_by_uid(uid)

  return {
    uid,
    kind: "counter",
    focus: () => { },
    snapshot: () => ({ kind: "counter", count }),
    mount: $(
      <div class="sf-block sf-widget">
        <span class="sf-badge">WIDGET</span>
        <span class="sf-widget-label">Интерактивный счётчик: <b>{count}</b></span>
        <div class="sf-actions">
          <button onclick={() => { count--; $self() }}>−1</button>
          <button onclick={() => { count++; $self() }}>+1</button>
          <button onclick={move_up} title="Вверх">↑</button>
          <button onclick={move_down} title="Вниз">↓</button>
          <button onclick={remove_me} title="Удалить">✕</button>
        </div>
      </div>
    ),
  }
}

const make_todo_block = (uid: number, initial_text: string, initial_done: boolean): EditorBlock => {
  let text = initial_text
  let done = initial_done

  const move_up = () => move_block_by_uid(uid, -1)
  const move_down = () => move_block_by_uid(uid, 1)
  const remove_me = () => remove_block_by_uid(uid)

  const span_ref = $ref(() => {
    const el = document.createElement("span")
    el.className = "sf-editable"
    el.contentEditable = "true"
    el.textContent = initial_text
    el.oninput = () => { text = el.textContent ?? "" }
    el.onkeydown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault()
        insert_after_uid(uid, { kind: "todo", text: "", done: false })
      } else if (e.key === "Backspace" && text.length === 0) {
        e.preventDefault()
        remove_block_by_uid(uid)
      }
    }
    return el
  })

  function toggle() {
    done = !done
    $self()
  }

  return {
    uid,
    kind: "todo",
    focus: () => span_ref.current.focus(),
    snapshot: () => ({ kind: "todo", text, done }),
    mount: $(
      <div class={done ? "sf-block sf-todo is-done" : "sf-block sf-todo"}>
        <input type="checkbox" checked={done} onchange={toggle} />
        <mount it={span_ref} />
        <div class="sf-actions">
          <button onclick={move_up} title="Вверх">↑</button>
          <button onclick={move_down} title="Вниз">↓</button>
          <button onclick={remove_me} title="Удалить">✕</button>
        </div>
      </div>
    ),
  }
}

const make_text_block = (uid: number, kind: "heading" | "paragraph" | "code", initial_text: string): EditorBlock => {
  let text = initial_text

  const move_up = () => move_block_by_uid(uid, -1)
  const move_down = () => move_block_by_uid(uid, 1)
  const remove_me = () => remove_block_by_uid(uid)

  const editable_ref = $ref(() => {
    const tag = kind === "heading" ? "h2" : kind === "code" ? "pre" : "p"
    const el = document.createElement(tag)
    el.className = `sf-editable sf-${kind}`
    el.contentEditable = "true"
    el.spellcheck = kind !== "code"
    el.textContent = initial_text

    el.oninput = () => {
      text = el.textContent ?? ""
    }

    el.onkeydown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey && kind !== "code") {
        e.preventDefault()
        const trimmed = text.trim()

        // Поддержка слэш-команд (/h1, /todo, /code, /widget)
        if (trimmed === "/h1") {
          replace_block_at(uid, { kind: "heading", text: "" })
          return
        }
        if (trimmed === "/todo") {
          replace_block_at(uid, { kind: "todo", text: "", done: false })
          return
        }
        if (trimmed === "/code") {
          replace_block_at(uid, { kind: "code", text: "// код здесь..." })
          return
        }
        if (trimmed === "/widget") {
          replace_block_at(uid, { kind: "counter", count: 1 })
          return
        }

        insert_after_uid(uid, { kind: "paragraph", text: "" })
      } else if (e.key === "Backspace" && text.length === 0) {
        e.preventDefault()
        remove_block_by_uid(uid)
      }
    }
    return el
  })

  return {
    uid,
    kind,
    focus: () => editable_ref.current.focus(),
    snapshot: () => ({ kind, text }),
    mount: $(
      <div class={`sf-block sf-block-${kind}`}>
        <mount it={editable_ref} />
        <div class="sf-actions">
          <button onclick={move_up} title="Вверх">↑</button>
          <button onclick={move_down} title="Вниз">↓</button>
          <button onclick={remove_me} title="Удалить">✕</button>
        </div>
      </div>
    ),
  }
}

build_block = (data: SerializedBlock): EditorBlock => {
  const uid = next_uid++
  if (data.kind === "counter") return make_counter_block(uid, data.count ?? 0)
  if (data.kind === "todo") return make_todo_block(uid, data.text ?? "", data.done ?? false)
  return make_text_block(uid, data.kind, data.text ?? "")
}

// 3. Обработчики тулбара

const add_heading = () => insert_after_uid(-1, { kind: "heading", text: "Новый заголовок" })
const add_paragraph = () => insert_after_uid(-1, { kind: "paragraph", text: "" })
const add_todo = () => insert_after_uid(-1, { kind: "todo", text: "Новая задача", done: false })
const add_code = () => insert_after_uid(-1, { kind: "code", text: "const speed = 1.05;" })
const add_counter = () => insert_after_uid(-1, { kind: "counter", count: 1 })

const stress_insert_1000 = () => {
  save_snapshot()
  const mid = Math.floor(blocks.size / 2)
  const t0 = performance.now()

  for (let i = 0; i < 1000; i++) {
    blocks.insert(mid + i, build_block({ kind: "paragraph", text: `PMA-блок #${i + 1} (вставлен в середину)` }))
  }

  const dt = (performance.now() - t0).toFixed(2)
  status_text = `⚡ Вставлено 1 000 блоков в середину за ${dt} мс (JS) · Всего блоков: ${blocks.size}`

  $root()
}

const undo_action = () => {
  const prev = undo_stack.pop()
  if (!prev) {
    status_text = "История Undo пуста"
    $root()
    return
  }
  blocks.deserialize(prev.map(build_block))
  status_text = `↩ Откат состояния · Всего блоков: ${blocks.size}`
  $root()
}

const export_json = () => {
  const json = JSON.stringify(blocks.serialize((b) => b.snapshot()), null, 2)
  console.log("[Stillflow WYSIWYG JSON]:\n", json)
  status_text = `JSON документа выведен в консоль (${blocks.size} блоков)`
  $root()
}

// 4. Стили и корневой компонент

const STYLES = `
  body { font-family: system-ui, -apple-system, sans-serif; background: #f6f7f9; color: #1f2328; margin: 0; padding: 24px; }
  .sf-editor { max-width: 780px; margin: 0 auto; background: #fff; border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,0.06); overflow: hidden; }
  .sf-toolbar { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px; background: #fafbfc; border-bottom: 1px solid #e5e7eb; }
  .sf-toolbar button { padding: 6px 12px; border: 1px solid #d0d7de; border-radius: 6px; background: #fff; cursor: pointer; font-size: 13px; font-weight: 500; }
  .sf-toolbar button:hover { background: #f3f4f6; }
  .sf-status { padding: 8px 16px; font-size: 12px; color: #57606a; background: #f0f6fc; border-bottom: 1px solid #d0d7de; }
  .sf-canvas { padding: 20px 24px 40px; display: flex; flex-direction: column; gap: 6px; }
  .sf-block { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 6px; transition: background 0.12s; }
  .sf-block:hover { background: #f8fafc; }
  .sf-editable { flex: 1; outline: none; margin: 0; min-height: 1.4em; line-height: 1.5; }
  .sf-heading { font-size: 1.5em; font-weight: 700; }
  .sf-paragraph { font-size: 15px; }
  .sf-code { font-family: ui-monospace, monospace; font-size: 13px; background: #f3f4f6; padding: 10px 12px; border-radius: 6px; }
  .sf-todo.is-done .sf-editable { text-decoration: line-through; opacity: 0.55; }
  .sf-widget { background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px 12px; }
  .sf-badge { font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: #dbeafe; color: #1d4ed8; }
  .sf-widget-label { flex: 1; font-size: 14px; }
  .sf-actions { display: flex; gap: 4px; opacity: 0.25; transition: opacity 0.12s; }
  .sf-block:hover .sf-actions { opacity: 1; }
  .sf-actions button { border: 1px solid #d0d7de; background: #fff; border-radius: 4px; padding: 2px 6px; cursor: pointer; font-size: 12px; }
`

const init_editor = () => {
  if (!document.getElementById("sf-wysiwyg-css")) {
    const style = document.createElement("style")
    style.id = "sf-wysiwyg-css"
    style.textContent = STYLES
    document.head.appendChild(style)
  }

  blocks.attach([
    build_block({ kind: "heading", text: "Stillflow Block Editor (PMA + Fenwick Tree)" }),
    build_block({ kind: "paragraph", text: "Нажмите Enter в конце строки для вставки абзаца. Попробуйте слэш-команды: /h1, /todo, /code или /widget + Enter." }),
    build_block({ kind: "todo", text: "Клик по чекбоксу перерисовывает только этот блок через локальный $self()", done: true }),
    build_block({ kind: "counter", count: 1 }),
  ])
}

init_editor()

const EditorApp = () => (
  <div class="sf-editor">
    <div class="sf-toolbar">
      <button onclick={add_heading}>+ Заголовок</button>
      <button onclick={add_paragraph}>+ Абзац</button>
      <button onclick={add_todo}>+ Чек-лист</button>
      <button onclick={add_code}>+ Код</button>
      <button onclick={add_counter}>+ Виджет</button>
      <button onclick={stress_insert_1000}>⚡ +1 000 блоков в середину</button>
      <button onclick={undo_action}>↩ Undo</button>
      <button onclick={export_json}>JSON</button>
    </div>
    <div class="sf-status">{status_text}</div>
    <div class="sf-canvas">
      <for select={blocks}>
        <mount it={$it.mount} />
      </for>
    </div>
  </div>
)

const Fabric = $(<EditorApp />)
const patch = Fabric(document.body)