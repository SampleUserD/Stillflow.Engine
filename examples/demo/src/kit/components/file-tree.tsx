import { collections, runtime } from "@stillflow/engine"
import { FsNode, FileSystemController } from "../state/fs.controller"

const { $it, $index } = runtime

export function FileTreeBranch(node: FsNode, index: number, depth: number, fs: FileSystemController, parent_collection: collections.Flushable<FsNode>) {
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
              fs.toggle_folder(node, index, parent_collection)
            }}>
              {node.expanded ? "▾ " : "▸ "}
            </span>
          </if>
          <else>
            <span class="tree-caret">• </span>
          </else>
          <span>{node.name}</span>
        </div>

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
