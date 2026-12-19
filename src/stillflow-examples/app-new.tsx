import { core, operators, collections } from "@stillflow/engine"
import { buildData } from "./data"

const { Stillflow, State } = core

type BenchmarkItem = {
  id: number
  label: string
}

type BenchmarkMapping = {
  previous_id: number | undefined
  current_id: number | undefined
  data: BenchmarkItem[]
  items: collections.Flushable<BenchmarkItem>
}

const stillflow = new Stillflow<BenchmarkMapping>(new State())
const factory = stillflow.factory()

const items = new collections.Flushable(new collections.Fenwick<BenchmarkItem>(500))
factory.add("collection", () => items)

const view = stillflow.compile({
  selection: operators.link({
    previous_id: stillflow.variable("previous_id").backref(),
    current_id: stillflow.variable("current_id").backref(),
  }),
  data: stillflow.variable("data").backref(),
  items: operators.is("collection"),
})

const state = stillflow.instantiate(view, factory)

function schedule_clear() {
  if (items.size === 0) return
  items.clear()
  items.shrink()
}

function deselect() {
  state.selection.current_id = undefined
  state.selection.previous_id = undefined
}

function is_selected(id: number) {
  return state.selection.current_id === id
}

function add(count: number = 1000) {
  const data = buildData(count)
  $patch($root, items.attach(data))
  stillflow.commit()
}

function create(count: number = 1000) {
  schedule_clear()
  deselect()
  add(count)
}

function run() {
  create(1000)
}

function run_lots() {
  create(10000)
}

function remove(id: number) {
  if (is_selected(id)) {
    state.selection.current_id = undefined
  }
  $patch($root, items.drop(id))
  stillflow.commit()
}

function select(id: number) {
  state.selection.previous_id = state.selection.current_id
  state.selection.current_id = id

  if (state.selection.previous_id !== undefined) {
    items.touch_field(state.selection.previous_id, "id")
  }

  $patch($root, items.touch_field(id, "id"))
  stillflow.commit()
}

function clear() {
  $patch($root, schedule_clear())
  stillflow.commit()
}

function update() {
  for (let index = 0, size = items.size; index < size; index += 10) {
    const item = items.at(index)
    item.label += " !!!"
    items.touch_field(index, "label")
  }
  $patch($root, items)
  stillflow.commit()
}

function swap() {
  if (items.size > 998) {
    $patch($root, items.swap(1, 998))
    stillflow.commit()
  }
}

function on_select(_: MouseEvent, it: number) {
  select(it)
}

function on_remove(_: MouseEvent, it: number) {
  remove(it)
}

function BenchmarkApplicationHeader() {
  return (
    <div class="col-md-6">
      <h1>Stillflow</h1>
    </div>
  )
}

function BenchmarkApplicationButton(text: string, id: string, handle: () => void) {
  return (
    <div class="col-sm-6 smallpad">
      <button type={"button" as const} class="btn btn-primary btn-block" id={id} onclick={handle}>
        {text}
      </button>
    </div>
  )
}

function BenchmarkApplicationTableRow(label: string, id: number, name: string, index: number) {
  return (
    <tr class={name}>
      <td class="col-md-1">{id}</td>
      <td class="col-md-4">
        <a sf: click={[on_select, index] as const}>{label}</a>
      </td>
      <td class="col-md-1">
        <a sf: click={[on_remove, index] as const}>
          <span aria-hidden="true" class="glyphicon glyphicon-remove" />
        </a>
      </td>
      <td class="col-md-6" />
    </tr>
  )
}

function BenchmarkApplicationTable() {
  return (
    <table class="table table-hover table-striped test-data">
      <tbody>
        <for select={items}>
          <BenchmarkApplicationTableRow
            label={$it.label}
            id={$it.id}
            name={is_selected($index + $it.id - $it.id) ? "danger" : String()}
            index={$index}
          />
        </for>
      </tbody>
    </table>
  )
}

function BenchmarkApplicationView() {
  return (
    <div id="app" class="container">
      <div class="jumbotron">
        <div class="row">
          <BenchmarkApplicationHeader />
          <div class="row">
            <div class="col-md-6">
              <BenchmarkApplicationButton text="Create 1,000 rows" id="run" handle={run} />
              <BenchmarkApplicationButton text="Create 10,000 rows" id="runlots" handle={run_lots} />
              <BenchmarkApplicationButton text="Append 1,000 rows" id="add" handle={() => add()} />
              <BenchmarkApplicationButton text="Update every 10th row" id="update" handle={update} />
              <BenchmarkApplicationButton text="Clear" id="clear" handle={clear} />
              <BenchmarkApplicationButton text="Swap rows" id="swaprows" handle={swap} />
            </div>
          </div>
        </div>
      </div>
      <BenchmarkApplicationTable />
      <span aria-hidden="true" class="preloadicon glyphicon glyphicon-remove" />
    </div>
  )
}

const Fabric = $(<BenchmarkApplicationView />)

Fabric(document.body)

stillflow.commit()
