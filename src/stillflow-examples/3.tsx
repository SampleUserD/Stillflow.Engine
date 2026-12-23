import { collections, runtime } from "@stillflow/engine"

function createFlushable<T>(initial: T[] = []) {
  const collection = collections.Flushable.fenwick<T>(16)

  collection.attach(initial)

  return collection
}

const children_l2 = createFlushable([{ title: 'Leaf 1.1', children: null }]);
const children_l1 = createFlushable([{ title: 'Branch 1', children: children_l2 }]);
const state = {
  tree: { title: 'Root', children: children_l1 },
};

function TreeNode(node) {
  return (
    <li class="tree-node">
      <span>{node.title}</span>
      <if condition={node.children && node.children.size > 0}>
        <ul>
          <for select={node.children}>
            <TreeNode node={$it} />
          </for>
        </ul>
      </if>
    </li>
  )
}

const Fabric = $(
  <ul class="root-tree">
    <TreeNode node={state.tree} />
  </ul>
)

Fabric(document.body)

$patch($root, state.tree.children.at(0).children.mutate_field(0, 'title', () => 'Leaf 1.1 Updated!'))