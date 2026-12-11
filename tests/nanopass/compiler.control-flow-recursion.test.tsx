// tests/compiler/control-flow-recursion.test.tsx
import { describe, it, expect, beforeEach } from 'vitest'
import { runtime, collections } from '@/index'

const { $, $it } = runtime

interface TreeNode {
  id: string
  label: string
  children: collections.Flushable<TreeNode>
}

function createFlushable<T>(children: T[]): collections.Flushable<T> {
  const flushable = collections.Flushable.fenwick<T>(16)

  flushable.attach(children)

  return flushable
}

function TreeBranch(node: TreeNode, depth: number) {
  let indent = 0, hasChildren = false

  return (
    <let indent={depth * 2} hasChildren={node.children.size > 0}>
      <li data-id={node.id} data-indent={indent}>
        <span class="label">{node.label}</span>
        <if when={hasChildren}>
          <ul class="nested">
            <for select={node.children}>
              <TreeBranch node={$it} depth={depth + 1} />
            </for>
          </ul>
        </if>
        <else>
          <span class="leaf-tag">[leaf]</span>
        </else>
      </li>
    </let>
  )
}

describe('Nested <for> / <if> / <let> with recursion', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('renders recursive tree with nested <let>, <if>/<else>, and <for> and updates reactively', () => {
    const roots = collections.Flushable.fenwick<TreeNode>()

    roots.attach([
      {
        id: '1',
        label: 'Root',
        children: createFlushable([
          {
            id: '1.1',
            label: 'Branch A',
            children: createFlushable([
              { id: '1.1.1', label: 'Leaf A1', children: createFlushable([]) },
            ]),
          },
          {
            id: '1.2',
            label: 'Leaf B',
            children: createFlushable([]),
          },
        ]),
      },
    ])

    const patch = $(
      <ul id="tree">
        <for select={roots}>
          <TreeBranch node={$it} depth={0} />
        </for>
      </ul>
    )(document.body)

    // Проверяем глубину и вычисления из <let> на всех 3 уровнях рекурсии
    expect(document.querySelector('[data-id="1"]')?.getAttribute('data-indent')).toBe('0')
    expect(document.querySelector('[data-id="1.1"]')?.getAttribute('data-indent')).toBe('2')
    expect(document.querySelector('[data-id="1.1.1"]')?.getAttribute('data-indent')).toBe('4')

    roots.clear()

    // Реактивно добавляем дочерний узел в Leaf B и вызываем patch()
    roots.attach([
      {
        id: '1',
        label: 'Root',
        children: createFlushable([
          {
            id: '1.2',
            label: 'Branch B (expanded)',
            children: createFlushable([
              { id: '1.2.1', label: 'New Child', children: createFlushable([]) },
            ]),
          },
        ]),
      },
    ])

    patch()

    expect(document.querySelector('[data-id="1.1"]')).toBeNull()
    expect(document.querySelector('[data-id="1.2"] > .leaf-tag')).toBeNull()
    expect(document.querySelector('[data-id="1.2.1"]')?.getAttribute('data-indent')).toBe('4')
    expect(document.querySelector('[data-id="1.2.1"] > .label')?.textContent).toBe('New Child')
  })
})
