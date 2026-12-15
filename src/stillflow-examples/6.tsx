import { runtime, collections } from '@stillflow/engine'

const { $, $it, $self } = runtime

const plugins = collections.Flushable.fenwick<any>()

function create_counter() {
  let counter = 1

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
    counter++

    $self()
  }

  function decrement() {
    counter--

    $self()
  }

  plugins.add(Counter)
}

function oninput() {
  create_counter()

  $self()
}

$(
  <div>
    <button onclick={oninput}>Add</button>
    <div>
      <for select={plugins}>
        <mount it={$it} />
      </for>
    </div>
  </div>
)(document.body)