import { collections, runtime } from "@stillflow/engine"

const { $, $it } = runtime

const plugins = collections.Flushable.fenwick<any>(16)

let value = 0

plugins.add({ node: $(<div>Hello 0!</div>), condition: (value: number) => value > 0 })
plugins.add({ node: $(<div>Hello 1!</div>), condition: (value: number) => value < 0 })
plugins.add({ node: $(<div>Hello 2!</div>), condition: (value: number) => value === 0 })
plugins.add({ node: $(<div>Hello 3!</div>), condition: () => false })
plugins.add({ node: $(<div>Hello 4!</div>), condition: () => false })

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