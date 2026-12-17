import { runtime } from "@stillflow/engine"

const { $, $ref, $self, $action } = runtime

let x = 20

const action = $action()
const canvas = $ref(() => document.createElement('canvas'))

function onclick() {
  action($self, () => x += 10)
}

const App = () => {
  let x = 20
  let color = String()
  let ctx = null

  return (
    <let color='#ff4d4f' ctx={canvas.current.getContext('2d')!}>
      <div class="stage" onclick={onclick}>
        <mount it={canvas} />
        <target id="canvas" context={ctx}>
          <rect x={x} y={30} width={150} height={80} fill={color} />
        </target>
      </div>
    </let>
  )
}

$(<App />)(document.body)