import { collections } from "@stillflow/engine"

let variable_1 = 0
let variable_2 = 3

let fabric = null

function create_simple() {
  let fabric = null

  return $(
    <let fabric={$(<div>Hello</div>)}>
      <div>
        <mount it={fabric} />
      </div>
    </let>
  )
}

$(
  <let fabric={create_simple()}>
    <div onclick={() => $patch($root, variable_1++)}>
      {variable_1}
      {variable_2}
      <mount it={fabric} />
    </div>
  </let>
)(document.body)
