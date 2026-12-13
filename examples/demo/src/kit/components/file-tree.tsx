import { runtime } from "@stillflow/engine"
import { FsNode, FileSystemController } from "../state/fs.controller"

const { $it, $index } = runtime

export function FileTreeBranch(node: FsNode, depth: number, fs: FileSystemController) {
  let indent = 0, hasChildren = false, isFolder = false

  function on_tree_node_click(event: Event, node: FsNode, fs: FileSystemController) {
    event.stopPropagation()
    fs.open_folder(node)
  }

  function on_tree_caret_click(event: Event, node: FsNode, fs: FileSystemController) {
    event.stopPropagation()
    fs.toggle_folder(node)
  }

  function on_keydown(event: KeyboardEvent, fs: FileSystemController) {
    const input = event.target as HTMLInputElement

    if (event.key === "Enter") {
      fs.commit_create(input.value)
      input.value = String()
    } else if (event.key === "Escape") {
      fs.cancel_create()
    }
  }

  return (
    <let indent={depth * 14} hasChildren={node.children.size > 0} isFolder={node.type === "folder"}>
      <li class="tree-node" onclick={(event: Event) => on_tree_node_click(event, node, fs)}>
        <div class="tree-row" style={`padding-left: ${indent}px`}>
          <if condition={isFolder}>
            <span class="tree-caret" onclick={(event: Event) => on_tree_caret_click(event, node, fs)}>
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
              onkeydown={(event: KeyboardEvent) => on_keydown(event, fs)}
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
