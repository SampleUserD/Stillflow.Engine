import { runtime } from '@stillflow/engine'
import { EditorBlock, EditorStore, SerializedBlock } from './types'
import {
  insert_after_uid,
  move_block_by_uid,
  remove_block_by_uid,
  replace_block_at,
} from './store'

const { $ref } = runtime

export const make_counter_block = (uid: number, initial_count: number, store: EditorStore): EditorBlock => {
  let count = initial_count

  const dec = () => {
    count--
    $self()
  }

  const inc = () => {
    count++
    $self()
  }

  const move_up = () => {
    move_block_by_uid(store, uid, -1)
    store.update()
  }

  const move_down = () => {
    move_block_by_uid(store, uid, 1)
    store.update()
  }

  const remove_me = () => {
    remove_block_by_uid(store, uid)
    store.update()
  }

  return {
    uid,
    kind: 'counter',
    focus: () => { },
    snapshot: () => ({ kind: 'counter', count }),
    mount: $(
      <div class="sf-block sf-widget">
        <span class="sf-badge">WIDGET</span>
        <span class="sf-widget-label">
          Интерактивный счётчик: <b>{count}</b>
        </span>
        <div class="sf-actions">
          <button onclick={dec}>−1</button>
          <button onclick={inc}>+1</button>
          <button onclick={move_up} title="Вверх">↑</button>
          <button onclick={move_down} title="Вниз">↓</button>
          <button onclick={remove_me} title="Удалить">✕</button>
        </div>
      </div>
    ),
  }
}

export const make_todo_block = (
  uid: number,
  initial_text: string,
  initial_done: boolean,
  store: EditorStore
): EditorBlock => {
  let text = initial_text
  let done = initial_done

  const toggle = () => {
    done = !done
    $self()
  }

  const move_up = () => {
    move_block_by_uid(store, uid, -1)
    store.update()
  }

  const move_down = () => {
    move_block_by_uid(store, uid, 1)
    store.update()
  }

  const remove_me = () => {
    remove_block_by_uid(store, uid)
    store.update()
  }

  const span_ref = $ref(() => {
    const el = document.createElement('span')
    el.className = 'sf-editable'
    el.contentEditable = 'true'
    el.textContent = initial_text
    el.oninput = () => {
      text = el.textContent ?? ''
    }
    el.onkeydown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        insert_after_uid(store, uid, { kind: 'todo', text: '', done: false })
        store.update()
      } else if (e.key === 'Backspace' && text.length === 0) {
        e.preventDefault()
        remove_block_by_uid(store, uid)
        store.update()
      }
    }
    return el
  })

  return {
    uid,
    kind: 'todo',
    focus: () => span_ref.current.focus(),
    snapshot: () => ({ kind: 'todo', text, done }),
    mount: $(
      <div class={done ? 'sf-block sf-todo is-done' : 'sf-block sf-todo'}>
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

export const make_text_block = (
  uid: number,
  kind: 'heading' | 'paragraph' | 'code',
  initial_text: string,
  store: EditorStore
): EditorBlock => {
  let text = initial_text

  const move_up = () => {
    move_block_by_uid(store, uid, -1)
    store.update()
  }

  const move_down = () => {
    move_block_by_uid(store, uid, 1)
    store.update()
  }

  const remove_me = () => {
    remove_block_by_uid(store, uid)
    store.update()
  }

  const editable_ref = $ref(() => {
    const tag = kind === 'heading' ? 'h2' : kind === 'code' ? 'pre' : 'p'
    const el = document.createElement(tag)
    el.className = `sf-editable sf-${kind}`
    el.contentEditable = 'true'
    el.spellcheck = kind !== 'code'
    el.textContent = initial_text

    el.oninput = () => {
      text = el.textContent ?? ''
    }

    el.onkeydown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey && kind !== 'code') {
        e.preventDefault()
        const trimmed = text.trim()

        if (trimmed === '/h1') {
          replace_block_at(store, uid, { kind: 'heading', text: '' })
          store.update()
          return
        }
        if (trimmed === '/todo') {
          replace_block_at(store, uid, { kind: 'todo', text: '', done: false })
          store.update()
          return
        }
        if (trimmed === '/code') {
          replace_block_at(store, uid, { kind: 'code', text: '// код здесь...' })
          store.update()
          return
        }
        if (trimmed === '/widget') {
          replace_block_at(store, uid, { kind: 'counter', count: 1 })
          store.update()
          return
        }

        insert_after_uid(store, uid, { kind: 'paragraph', text: '' })
        store.update()
      } else if (e.key === 'Backspace' && text.length === 0) {
        e.preventDefault()
        remove_block_by_uid(store, uid)
        store.update()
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

export const default_block_factory = (uid: number, data: SerializedBlock, store: EditorStore): EditorBlock => {
  if (data.kind === 'counter') return make_counter_block(uid, data.count ?? 0, store)
  if (data.kind === 'todo') return make_todo_block(uid, data.text ?? '', data.done ?? false, store)
  return make_text_block(uid, data.kind, data.text ?? '', store)
}
