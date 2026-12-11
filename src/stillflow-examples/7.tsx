import { runtime } from "@stillflow/engine"
import { LetTestView } from "./2"
import { Button } from "./2"

const { $ } = runtime

function TreeNode(depth: number) {
  return (
    <div>
      <if condition={depth >= 10}>
        <div>Hello last!</div>
        <Button text="Last!" />
      </if>
      <else>
        <div>Hello {depth}! Hello {depth}! Hello {depth}!</div>
        <TreeNode depth={depth + 1} />
        <LetTestView t={1} />
      </else>
    </div>
  )
}

const Fabric = $(<TreeNode depth={0} />)

Fabric(document.body)

