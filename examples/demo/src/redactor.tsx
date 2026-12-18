import './wysiwyg/editor.css'
import { EditorStore } from './wysiwyg/types'
import { default_block_factory } from './wysiwyg/blocks'
import {
  create_editor_store,
  export_json,
  get_status,
  init_document,
  insert_after_uid,
  stress_insert_1000,
  undo_last,
} from './wysiwyg/store'


function EditorApp(store: EditorStore) {
  store.update = () => $root()

  const add_heading = () => {
    insert_after_uid(store, -1, { kind: 'heading', text: 'Новый заголовок' })
    $root()
  }

  const add_paragraph = () => {
    insert_after_uid(store, -1, { kind: 'paragraph', text: '' })
    $root()
  }

  const add_todo = () => {
    insert_after_uid(store, -1, { kind: 'todo', text: 'Новая задача', done: false })
    $root()
  }

  const add_code = () => {
    insert_after_uid(store, -1, { kind: 'code', text: 'const speed = 1.05;' })
    $root()
  }

  const add_counter = () => {
    insert_after_uid(store, -1, { kind: 'counter', count: 1 })
    $root()
  }

  const handle_stress = () => {
    stress_insert_1000(store)
    $root()
  }

  const handle_undo = () => {
    undo_last(store)
    $root()
  }

  const handle_export = () => {
    export_json(store)
    $root()
  }

  return $(
    <div class="sf-editor">
      <div class="sf-toolbar">
        <button onclick={add_heading}>+ Заголовок</button>
        <button onclick={add_paragraph}>+ Абзац</button>
        <button onclick={add_todo}>+ Чек-лист</button>
        <button onclick={add_code}>+ Код</button>
        <button onclick={add_counter}>+ Виджет</button>
        <button onclick={handle_stress}>⚡ +1 000 блоков в середину</button>
        <button onclick={handle_undo}>↩ Undo</button>
        <button onclick={handle_export}>JSON</button>
      </div>
      <div class="sf-status">{get_status(store)}</div>
      <div class="sf-canvas">
        <for select={store.blocks}>
          <mount it={$it.mount} />
        </for>
      </div>
    </div>
  )
}

const main_store = create_editor_store(default_block_factory)
init_document(main_store)

$(<mount it={EditorApp(main_store)} />)(document.body)
