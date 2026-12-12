import { runtime } from "@stillflow/engine"
import { FsNode, FileSystemController } from "../state/fs.controller"

const { $it, $index } = runtime

export function FileTreeBranch(node: FsNode, depth: number, fs: FileSystemController) {
  let indent = 0, hasChildren = false, isFolder = false

  return (
    <let indent={depth * 14} hasChildren={node.children.size > 0} isFolder={node.type === "folder"}>
      <li class="tree-node" onclick={event => {
        event.stopPropagation()
        fs.open_folder(node)
      }}>
        <div class="tree-row" style={`padding-left: ${indent}px`}>
          <if condition={isFolder}>
            <span class="tree-caret" onclick={(event) => {
              event.stopPropagation()
              fs.toggle_folder(node)
            }}>
              {node.expanded ? "▾ " : "▸ "}
            </span>
          </if>
          <else>
            <span class="tree-caret">• </span>
          </else>
          <span>{node.name}</span>
        </div>

        <if condition={fs.creating_type !== null && fs.current_folder === node}>
          <div class="inline-create" style={`padding-left: ${(depth + 1) * 14 + 8}px`}>
            <input
              type="text"
              class="inline-input"
              placeholder={fs.creating_type === "folder" ? "folder-name..." : "file.tsx..."}
              onblur={() => fs.cancel_create()}
              onkeydown={(e) => {
                const input = e.target
                if (e.key === "Enter") {
                  fs.commit_create(input.value)
                  input.value = String()
                } else if (e.key === "Escape") {
                  fs.cancel_create()
                }
              }}
            />
          </div>
        </if>

        <if condition={isFolder && hasChildren && node.expanded}>
          <ul class="tree-list">
            <for select={node.children}>
              <FileTreeBranch node={$it} index={$index} depth={depth + 1} fs={fs} parent_collection={node.children} />
            </for>
          </ul>
        </if>
      </li>
    </let>
  )
}
