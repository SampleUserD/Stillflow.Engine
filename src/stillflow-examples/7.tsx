import { runtime } from "@stillflow/engine"

const { $ } = runtime

function TreeNode(depth: number) {
  return (
    <div>
      <if condition={depth >= 10}>
        <div>Hello last!</div>
      </if>
      <else>
        <div>Hello {depth}! Hello {depth}! Hello {depth}!</div>
        <TreeNode depth={depth + 1} />
      </else>
    </div>
  )
}

const Fabric = $(<TreeNode depth={0} />)

Fabric(document.body)

