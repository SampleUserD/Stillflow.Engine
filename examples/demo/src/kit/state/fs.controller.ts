import { core, collections } from "@stillflow/engine"

const { Stillflow, State } = core

export type FsNode = {
  id: number
  name: string
  type: "folder" | "file"
  size: string
  content?: string
  expanded: boolean
  children: collections.Flushable<FsNode>
}

type FsMapping = {
  current_folder_name: string
  selected_id: number | undefined
  previous_id: number | undefined
}

export class FileSystemController {
  private _core = new Stillflow<FsMapping>(new State())
  private _factory = this._core.factory()
  private _uid = 100

  public root: FsNode
  public active_items = new collections.Flushable<FsNode>(new collections.Fenwick(64))
  public active_node: FsNode | null = null

  public current_folder: FsNode
  public creating_type: "folder" | "file" | null = null

  private _view: {
    current_folder_name: string
    selected_id: number | undefined
    previous_id: number | undefined
  }

  constructor() {
    const view = this._core.compile({
      current_folder_name: this._core.variable("current_folder_name").backref(),
      selected_id: this._core.variable("selected_id").backref(),
      previous_id: this._core.variable("previous_id").backref(),
    })

    this._view = this._core.instantiate(view, this._factory)

    this.root = this.make_folder("stillflow-project", true, [
      this.make_folder("src", true, [
        this.make_file("compiler.ts", "14.2 KB", "8-phase AOT TSX compiler with SMI masks & SoA"),
        this.make_file("fenwick.ts", "2.1 KB", "Dynamic Fenwick tree with 2x growth factor"),
      ]),
      this.make_folder("ui", false, [
        this.make_file("Button.tsx", "0.4 KB", "export function Button(text: string) { ... }"),
        this.make_file("index.ts", "0.2 KB", "export * from './Button'"),
      ]),
      this.make_file("README.md", "3.8 KB", "# Stillflow Engine — 4.9 KB runtime, 1.05 benchmark"),
    ])

    this.current_folder = this.root

    this.open_folder(this.root)
  }

  private make_folder(name: string, expanded = false, children: FsNode[] = []): FsNode {
    const col = new collections.Flushable<FsNode>(new collections.Fenwick(16))

    if (children.length > 0) col.attach(children)

    return { id: this._uid++, name, type: "folder", size: "—", expanded, children: col }
  }

  private make_file(name: string, size: string, content: string): FsNode {
    return { id: this._uid++, name, type: "file", size, content, expanded: false, children: new collections.Flushable(new collections.Fenwick(4)) }
  }

  public open_folder(folder: FsNode) {
    if (folder.type !== "folder") {
      this.select_item(folder)
      return
    }
    this.current_folder = folder
    this.active_node = folder
    this._view.current_folder_name = folder.name
    this._view.selected_id = undefined
    this._view.previous_id = undefined

    this.active_items.clear()
    const snapshot: FsNode[] = []
    for (let i = 0; i < folder.children.size; i++) {
      snapshot.push(folder.children.at(i))
    }
    this.active_items.attach(snapshot)
    this._core.commit()
  }

  public start_create(type: "folder" | "file") {
    this.current_folder.expanded = true
    this.creating_type = type
    this._core.commit()
    queueMicrotask(() => {
      const el = document.querySelector(".inline-input") as HTMLInputElement | null
      el?.focus()
    })
  }

  public cancel_create() {
    this.creating_type = null
    this._core.commit()
  }

  public commit_create(raw_name: string) {
    const name = raw_name.trim()
    this.creating_type = null
    if (!name) {
      this._core.commit()
      return
    }

    const node = this.creating_type === "folder" || !name.includes(".")
      ? this.make_folder(name, true)
      : this.make_file(name, "0 B", `// ${name}\n`)

    this.current_folder.children.add(node)
    this.active_items.add(node)

    if (node.type === "folder") {
      this.open_folder(node)
    } else {
      this.select_item(node)
    }
  }

  public update_file_content(text: string) {
    if (!this.active_node || this.active_node.type !== "file") return
    this.active_node.content = text
    const bytes = new TextEncoder().encode(text).length
    this.active_node.size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
    this.active_items.for_each((_, index) => this.active_items.touch(index))
    this._core.commit()
  }

  public toggle_folder(folder: FsNode) {
    folder.expanded = !folder.expanded

    this._core.commit()
  }

  public select_item(node: FsNode) {
    this._view.previous_id = this._view.selected_id
    this._view.selected_id = node.id
    this.active_node = node
    this._core.commit()
  }

  public add_mock_files(count = 500) {
    if (!this.active_node || this.active_node.type !== "folder") return

    const batch: FsNode[] = []

    for (let i = 0; i < count; i++) {
      batch.push(this.make_file(`module_${this._uid}.tsx`, `${(i % 12) + 1}.4 KB`, `// Auto-generated module #${i}`))
    }

    this.active_node.children.attach(batch)
    this.active_items.attach(batch)
    this._core.commit()
  }

  public is_selected(id: number) {
    return this._view.selected_id === id
  }

  public get folder_title() {
    return this._view.current_folder_name
  }

  public get preview_text() {
    return this.active_node?.content || `Folder: ${this.active_node?.name || "root"} (${this.active_items.size} items)`
  }

  public get core() {
    return this._core
  }

  public get is_editing_file() {
    return this.active_node?.type === "file"
  }
}