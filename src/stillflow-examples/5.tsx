import { collections, runtime } from "@stillflow/engine"

const plugins = collections.Flushable.fenwick<any>(16)

let value = 0

function add(title: number) {
  return $(<div>Hello {title}!</div>)
}

plugins.add({ node: add(0), condition: (value: number) => value > 0 })
plugins.add({ node: add(1), condition: (value: number) => value < 0 })
plugins.add({ node: add(2), condition: (value: number) => value === 0 })
plugins.add({ node: add(3), condition: () => false })
plugins.add({ node: add(4), condition: () => false })

function PluginView() {
  function oninput(event: Event) {
    const target = event.target as HTMLInputElement

    value = parseInt(target.value)

    console.log(value)

    patch()
  }

  return (
    <div id="container">
      <input type="range" oninput={oninput} />
      <for select={plugins}>
        <if when={$it.condition(value)}>
          <mount it={$it.node} />
        </if>
      </for>
    </div>
  )
}

const Fabric = $(<PluginView />)

const patch = Fabric(document.body)