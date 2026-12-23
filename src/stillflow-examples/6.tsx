import { collections } from '@stillflow/engine'

let type: 'header' | 'counter' = 'header'

const plugins = collections.Flushable.fenwick<any>()

function create_counter() {
  let counter = 0

  const Counter = $(
    <div>
      <div>
        <span>{counter}</span>
      </div>
      <button type={"button" as const} onclick={increment}>Increment</button>
      <button type={"button" as const} onclick={decrement}>Decrement</button>
    </div>
  )

  function increment() {
    $patch($self, counter++)
  }

  function decrement() {
    $patch($self, counter--)
  }

  plugins.add(Counter)
}

function create_header() {
  plugins.add(
    $(<h1>Hello!</h1>)
  )
}

function create(type: 'header' | 'counter') {
  switch (type) {
    case 'header':
      return create_header()
    case 'counter':
      return create_counter()
  }
}

function oninput(event: Event) {
  const target = event.target as HTMLSelectElement

  type = target.value as 'header' | 'counter'
}

function onclick() {
  $patch($self, create(type))
}

const Fabric = $(
  <div>
    <select oninput={oninput}>
      <option value="header">Header</option>
      <option value="counter">Counter</option>
    </select>
    <button onclick={onclick}>
      Add
    </button>
    <div>
      <for select={plugins}>
        <mount it={$it} />
      </for>
    </div>
  </div>
)

Fabric(document.body)