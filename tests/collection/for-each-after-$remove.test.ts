import { describe, it, expect } from 'vitest'
import { FenwickCollection } from '@/stillflow-collection/os-fenwick'
import { as_physical } from '@/stillflow-collection/abstract/collection.index'

describe('FenwickCollection.for_each', () => {
  it('yields remaining items with sequential logical indices after removals', () => {
    const collection = new FenwickCollection<string>()
    collection.attach(['a', 'b', 'c', 'd'])

    collection.$remove(as_physical(0))
    collection.$remove(as_physical(2))

    const visited: Array<[string, number]> = []
    collection.for_each((item, index) => {
      visited.push([item, index])
    })

    expect(visited).toEqual([
      ['b', 0],
      ['d', 1],
    ])
  })

  it('works properly after clear() and subsequent additions and removals', () => {
    const collection = new FenwickCollection<string>()
    collection.attach(['old1', 'old2'])
    collection.clear()

    collection.attach(['x', 'y', 'z'])
    collection.$remove(as_physical(0))

    const visited: Array<[string, number]> = []
    collection.for_each((item, index) => {
      visited.push([item, index])
    })

    expect(visited).toEqual([
      ['y', 0],
      ['z', 1],
    ])
  })
})
