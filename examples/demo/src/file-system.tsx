import "./kit/styles.css"

import { FileSystemController } from "./kit/state/fs.controller"
import { ActionButton } from "./kit/ui/index"
import { FileTreeBranch } from "./kit/components/file-tree"
import { FileList } from "./kit/components/file-list"

const fs = new FileSystemController()

function App() {
  function on_input(event: Event) {
    event.stopPropagation()

    const target = event.target as HTMLInputElement

    fs.update_file_content(target.value)
  }

  return (
    <div class="explorer">
      <nav style="margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center;">
        <span style="font-size: 0.85rem; color: #6b7280;">@stillflow/engine • File System</span>
        <a href="./market.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
          Live Market Monitor (Batcher) →
        </a>
        <a href="./index.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
          State & Snapshot Inspector →
        </a>
        <a href="./redactor.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
          WYSIWYG-redactor →
        </a>
      </nav>
      <header class="toolbar">
        <strong>/{fs.folder_title}</strong>
        <ActionButton label="+500 files (test)" onClick={() => fs.add_mock_files(500)} />
      </header>

      <main class="workspace">
        <aside class="sidebar">
          <div class="sidebar-header">
            <span>EXPLORER</span>
            <div class="sidebar-actions">
              <button type={"button" as const} class="icon-btn" title="New File" onclick={() => fs.start_create("file")}>+ 📄</button>
              <button type={"button" as const} class="icon-btn" title="New Folder" onclick={() => fs.start_create("folder")}>+ 📁</button>
            </div>
          </div>

          <ul class="tree-list">
            <FileTreeBranch node={fs.root} depth={0} fs={fs} />
          </ul>
        </aside>

        <section class="content">
          <FileList fs={fs} />

          <if condition={fs.is_editing_file}>
            <textarea
              class="editor-area"
              value={fs.active_node?.content || ""}
              oninput={(event: Event) => on_input(event)}
              placeholder="Write code or notes here..."
            />
          </if>
          <else>
            <pre class="preview">{fs.preview_text}</pre>
          </else>
        </section>
      </main>
    </div>
  )
}

const patch = $(<App />)(document.body)
fs.core.on(() => patch())
fs.core.commit()
