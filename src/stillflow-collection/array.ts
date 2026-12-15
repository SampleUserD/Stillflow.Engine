import { LogicalIndex, PhysicalIndex, as_logical, as_physical } from "@/stillflow-collection/abstract/collection.index.js"
import { GleeCollection } from "@/stillflow-collection/abstract/collection.glee.js"

export class ArrayCollection<T> extends GleeCollection<T> {
  private _data: T[]

  public constructor(initial: T[] = []) {
    super()
    this._data = initial
  }

  public $to_logical(index: PhysicalIndex): LogicalIndex {
    return as_logical(index)
  }

  public $to_physical(id: LogicalIndex): PhysicalIndex {
    return as_physical(id)
  }

  public $at(id: PhysicalIndex): T {
    return this._data[id]
  }

  public $set(id: PhysicalIndex, value: T): void {
    this._data[id] = value
  }

  public $swap(i: PhysicalIndex, j: PhysicalIndex): void {
    const tmp = this._data[i]
    this._data[i] = this._data[j]
    this._data[j] = tmp
  }

  public $mutate(index: PhysicalIndex, mutator: (value: T) => void): void {
    mutator(this._data[index])
  }

  public $mutate_field<K extends keyof T & string>(index: PhysicalIndex, field: K, value: T[K]): void {
    this._data[index][field] = value
  }

  public add(value: T): void {
    this._data.push(value)
  }

  public insert(index: LogicalIndex, value: T): void {
    this._data.splice(index, 0, value)
  }

  public attach(value: T[]): void {
    this._data = this._data.concat(value)
  }

  public $remove(id: PhysicalIndex): void {
    this._data.splice(id, 1)
  }

  public $remove_range(left: PhysicalIndex, right: PhysicalIndex): void {
    if (left <= right) {
      this._data.splice(left, right - left + 1)
    }
  }

  public serialize<R = T>(map: (item: T) => R): R[] {
    return this._data.map(item => map(item))
  }

  public deserialize(items: T[]): void {
    this._data = items
  }

  public shrink(): void {
    // Для плоского массива ничего делать не нужно — дырок нет
  }

  public clear(): void {
    this._data.length = 0
  }

  public for_each(site: (item: T, index: number) => void): void {
    for (let index = 0, size = this._data.length; index < size; index++) {
      site(this._data[index], index)
    }
  }

  public get $size(): number {
    return this._data.length
  }
}