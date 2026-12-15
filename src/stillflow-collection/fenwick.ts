import { LogicalIndex, PhysicalIndex, as_logical, as_physical } from "@/stillflow-collection/abstract/collection.index.js"
import { GleeCollection } from "@/stillflow-collection/abstract/collection.glee.js"
import { Fenwick } from "./utilities/fenwick-tree.js"

export class FenwickCollection<T> extends GleeCollection<T> {
  private static GROW = 2
  private static REMOVE_COUNT = 1

  private _removes: Set<number> = new Set()
  private _tree: Fenwick

  private _shift: number = 0
  private _data: T[]

  public constructor(private _size: number = 1) {
    super()

    this._data = new Array<T>()
    this._tree = new Fenwick(this._size)
  }

  public $to_logical(index: PhysicalIndex): LogicalIndex {
    if (this._removes.size === 0) {
      return as_logical(index)
    }

    const removed_count = index > 0 ? this._tree.count(index - 1) : 0

    return as_logical(index - removed_count)
  }

  public $to_physical(id: LogicalIndex): PhysicalIndex {
    if (this._removes.size === 0) {
      return as_physical(id)
    }

    let physical_index = 0
    let sum_removed = 0
    let step = 1

    const active_length = this._data.length - this._shift

    // Находим наибольшую степень двойки <= size
    while (step * 2 < active_length) {
      step *= 2
    }

    for (let bit = step; bit > 0; bit >>= 1) {
      const next = physical_index + bit

      if (next <= active_length) {
        // В 1-индексированном Фенвике _tree.raw[next] хранит сумму ровно на [physical_index + 1 .. next]
        const next_removed = sum_removed + this._tree.at(next)

        if (next - next_removed <= id) {
          physical_index = next
          sum_removed = next_removed
        }
      }
    }

    return as_physical(physical_index)
  }

  public $at(id: PhysicalIndex): T {
    return this._data[id + this._shift]
  }

  public $set(id: PhysicalIndex, value: T): void {
    this._data[id + this._shift] = value
  }

  public $swap(i: PhysicalIndex, j: PhysicalIndex): void {
    const temporary = this.$at(i)

    this.$set(i, this.$at(j))
    this.$set(j, temporary)
  }

  public $mutate(index: PhysicalIndex, mutator: (value: T) => void): void {
    mutator(this.$at(index))
  }

  public $mutate_field<K extends keyof T & string>(index: PhysicalIndex, field: K, value: T[K]): void {
    this._data[index][field] = value
  }

  public shrink(): void {
    if (this._shift !== 0) {
      this._data.copyWithin(0, this._shift)
      this._data.length = this._data.length - this._shift
      this._shift = 0
    }

    if (this._removes.size > 0) {
      for (const id of this._removes) {
        this._tree.add(id, -FenwickCollection.REMOVE_COUNT)
      }

      let write = 0

      for (let read = 0; read < this._data.length; read++) {
        if (!this._removes.has(read)) {
          this._data[write++] = this._data[read]
        }
      }

      this._data.length = write

      this._removes.clear()
    }
  }

  public clear(): void {
    this._shift = this._data.length
    this._size = this._data.length + 1

    for (const id of this._removes) {
      this._tree.add(id, -FenwickCollection.REMOVE_COUNT)
    }

    this._removes.clear()
  }

  public add(value: T): void {
    const index = this._data.push(value)

    if (index >= this._size) {
      this._tree = this._tree.grow(this._size)
      this._size *= FenwickCollection.GROW
    }
  }

  public attach(value: T[]): void {
    this._data = this._data.concat(value)

    const index = this._data.length

    while (index >= this._size) {
      this._tree = this._tree.grow(this._size)
      this._size *= FenwickCollection.GROW
    }
  }

  public insert(index: LogicalIndex, value: T): void {
    this.add(value)
  }

  public serialize<R = T>(map: (item: T) => R): R[] {
    this.shrink()

    const result = new Array<R>(this.$size)

    for (let index = 0; index < result.length; index++) {
      result[index] = map(this.at(as_logical(index)))
    }

    return result
  }

  public deserialize(items: T[]): void {
    this.clear()
    this.attach(items)
  }

  public for_each(site: (item: T, index: number) => void): void {
    if (this._removes.size === 0) {
      for (let index = this._shift, size = this._data.length; index < size; index++) {
        site(this._data[index], index - this._shift)
      }
    } else {
      let logical: number = 0

      for (let physical = this._shift, size = this._data.length; physical < size; physical++) {
        if (this._removes.has(physical - this._shift) === false) {
          site(this._data[physical], logical++)
        }
      }
    }
  }

  public $remove(id: PhysicalIndex): void {
    if (this._removes.has(id) === false) {
      this._tree.add(id, FenwickCollection.REMOVE_COUNT)
      this._removes.add(id)
    }
  }

  public $remove_range(left: PhysicalIndex, right: PhysicalIndex): void {
    if (left > right) {
      return
    }

    for (let index = left; index <= right; index++) {
      this.$remove(index)
    }
  }

  public get $size(): number {
    return this._data.length - this._shift - this._removes.size
  }

  public get $capacity(): number {
    return this._size
  }
}