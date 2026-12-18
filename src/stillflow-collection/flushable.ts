import { Delta, clear_delta } from "./abstract/collection.delta.js"
import { GleeCollection } from "@/stillflow-collection/abstract/collection.glee.js"
import { Flusher } from "@/stillflow-collection/abstract/collection.flusher.js"
import { as_logical, as_physical } from "@/stillflow-collection/index.js"
import { FenwickCollection } from "@/stillflow-collection/os-fenwick.js"
import { ArrayCollection } from "@/stillflow-collection/array.js"
import { LogicalIndex } from "@/stillflow-collection/abstract/collection.index.js"

export class FlushableCollection<T> implements Flusher<T> {
  private _front: Delta<T> = {
    addes: 0,
    swaps: new Map(),
    insert_ids: [],
    insert_items: [],
    insert_keys: [],
    update_keys: [],
    update_ids: [],
    update_items: [],
    removes: new Set(),
    replaces: false,
    clears: false
  }

  private _back: Delta<T> = {
    addes: 0,
    swaps: new Map(),
    insert_ids: [],
    insert_items: [],
    insert_keys: [],
    update_keys: [],
    update_ids: [],
    update_items: [],
    removes: new Set(),
    replaces: false,
    clears: false
  }

  private push_logical_update(logical_idx: LogicalIndex, key: string): void {
    this._front.update_ids.push(logical_idx)
    this._front.update_keys.push(key)
    this._front.update_items.push(this._base.at(logical_idx))
  }

  public constructor(private _base: GleeCollection<T>) { }

  public at(index: number): T {
    return this._base.at(as_logical(index))
  }

  public add(value: T): void {
    this._front.addes++

    this._base.add(value)
  }

  public set(index: number, value: T): void {
    const logical = as_logical(index)

    this._base.set(logical, value)

    this.push_logical_update(logical, '')
  }

  public swap(i: number, j: number): void {
    const li = as_logical(i)
    const lj = as_logical(j)

    this._base.swap(li, lj)
    this._front.swaps.set(li, lj)
  }

  public index_of(key: number): number {
    return this._base.$to_logical(as_physical(key))
  }

  public attach(value: T[]): void {
    this._front.addes += value.length

    this._base.attach(value)
  }

  public mutate(index: number, mutator: (value: T) => void): void {
    const logical = as_logical(index)

    this._base.mutate(logical, mutator)

    this.push_logical_update(logical, '')
  }

  public mutate_field<K extends keyof T & string>(index: number, key: K, mutator: (value: T[K]) => T[K]): void {
    const value = this.at(index)
    const logical = as_logical(index)

    this._base.mutate_field(logical, key, mutator(value[key]))

    this.push_logical_update(logical, key)
  }

  public direct_mutate_field<K extends keyof T & string>(index: number, key: K, value: T[K]): void {
    const logical = as_logical(index)

    this._base.mutate_field(logical, key, value)

    this.push_logical_update(logical, key)
  }

  public shrink(): void {
    this._base.shrink()
  }

  public clear(): void {
    this._front.clears = true
    this._base.clear()
  }

  public touch(id: number): void {
    const index = this._base.$to_logical(as_physical(id))

    this._front.update_ids.push(index)
    this._front.update_keys.push('')
    this._front.update_items.push(this._base.at(index))
  }

  public touch_field(id: number, key: keyof T & string): void {
    const index = this._base.$to_logical(as_physical(id))

    this._front.update_ids.push(index)
    this._front.update_keys.push(key)
    this._front.update_items.push(this._base.at(index))
  }

  /**
   * Drops an item by its original creation index (`$index` inside `<for>`)
   * resolving holes in $O(\log n)$ without re-indexing existing rows
   * 
   * @param id Original physical index captured when the row was created
   */
  public drop(id: number): void {
    const logical = this._base.$to_logical(as_physical(id))

    this._base.$remove(as_physical(id))
    this._front.removes.add(logical)
  }

  /**
   * Removes an item by its current logical index (`0 .. size - 1`)
   * 
   * @param id Current logical position of the item in the list
   */
  public remove(id: number): void {
    this._base.remove(as_logical(id))

    this._front.removes.add(as_logical(id))
  }

  public insert(id: number, item: T): void {
    this._base.insert(as_logical(id), item)

    this._front.insert_keys.push(this._base.$to_physical(as_logical(id)))
    this._front.insert_ids.push(as_logical(id))
    this._front.insert_items.push(item)
  }

  public remove_range(left: number, right: number): void {
    for (let id = left; id <= right; id++) {
      this.remove(id)
    }
  }

  public serialize<R = T>(map: (item: T) => R): R[] {
    return this._base.serialize(map)
  }

  public deserialize(items: T[]): void {
    this._front.clears = true
    this._front.addes = items.length
    this._base.deserialize(items)
  }

  public for_each(site: (item: T, index: number) => void): void {
    this._base.for_each(site)
  }

  public flush(): Delta<T> {
    this._front.replaces = (this._front.addes > 0) && (this._front.clears)
    this._front.clears = (this._front.addes <= 0) && (this._front.clears)
    this._front.addes = this._front.replaces ? 0 : this._front.addes

    const temporary = this._front
    this._front = this._back
    this._back = temporary

    clear_delta(this._front)

    return this._back
  }

  public get size(): number {
    return this._base.size
  }

  public static fenwick<T>(initial_capacity: number = 16): FlushableCollection<T> {
    return new FlushableCollection<T>(new FenwickCollection(initial_capacity))
  }

  public static array<T>(initial: T[] = []): FlushableCollection<T> {
    return new FlushableCollection<T>(new ArrayCollection(initial))
  }
}