import { runtime } from "@stillflow/engine"
import { FileSystemController } from "../state/fs.controller"
import { TypeBadge } from "../ui"

const { $it } = runtime

export function FileList(fs: FileSystemController) {
  return (
    <table class="fs-table">
      <tbody>
        <for select={fs.active_items}>
          <tr class={fs.is_selected($it.id) ? "row selected" : "row"} onclick={() => fs.select_item($it)}>
            <td><TypeBadge isFolder={$it.type === "folder"} /></td>
            <td>{$it.name}</td>
            <td>{$it.size}</td>
          </tr>
        </for>
      </tbody>
    </table>
  )
}
