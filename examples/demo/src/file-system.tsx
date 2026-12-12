import { runtime } from "@stillflow/engine"
import "./kit/styles.css"

import { FileSystemController } from "./kit/state/fs.controller"
import { ActionButton } from "./kit/ui/index"
import { FileTreeBranch } from "./kit/components/file-tree"
import { FileList } from "./kit/components/file-list"

const { $ } = runtime
const fs = new FileSystemController()

function App() {
  return (
    <div class="explorer">
      <nav style="margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center;">
        <span style="font-size: 0.85rem; color: #6b7280;">@stillflow/engine • File System</span>
        <a href="./market.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
          Live Market Monitor (Batcher) →
        </a>
        <a href="./market.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
          State & Snapshot Inspector →
        </a>
      </nav>
      <header class="toolbar">
        <strong>/{fs.folder_title}</strong>
        <ActionButton label="+500 files (test)" onClick={() => fs.add_mock_files(500)} />
      </header>

      <main class="workspace">
        <aside class="sidebar">
          <ul class="tree-list">
            <FileTreeBranch node={fs.root} index={0} depth={0} fs={fs} parent_collection={null} />
          </ul>
        </aside>

        <section class="content">
          <FileList fs={fs} />
          <pre class="preview">{fs.preview_text}</pre>
        </section>
      </main>
    </div>
  )
}

const patch = $(<App />)(document.body)
fs.core.on(() => patch())
fs.core.commit()
