import { LogicalIndex, PhysicalIndex } from "@/stillflow-collection/abstract/collection.index"
import { LogicalCollection } from "@/stillflow-collection/abstract/collection.logical"
import { PhysicalCollection } from "@/stillflow-collection/abstract/collection.physical"
import { SerializableCollection } from "@/stillflow-collection/abstract/collection.serializable"

export abstract class GleeCollection<T> implements PhysicalCollection<T>, LogicalCollection<T>, SerializableCollection<T> {
  public abstract $to_logical(index: PhysicalIndex): LogicalIndex

  public abstract $to_physical(id: LogicalIndex): PhysicalIndex

  public abstract $at(index: PhysicalIndex): T

  public abstract $set(index: PhysicalIndex, value: T): void

  public abstract $swap(i: PhysicalIndex, j: PhysicalIndex): void

  public abstract $mutate(index: PhysicalIndex, mutator: (value: T) => void): void

  public abstract $mutate_field<K extends keyof T & string>(index: PhysicalIndex, field: K, value: T[K]): void

  public abstract $remove(index: PhysicalIndex): void

  public abstract $remove_range(left: PhysicalIndex, right: PhysicalIndex): void

  public abstract shrink(): void

  public at(id: LogicalIndex): T {
    return this.$at(this.$to_physical(id))
  }

  public set(id: LogicalIndex, value: T): void {
    this.$set(this.$to_physical(id), value)
  }

  public swap(i: LogicalIndex, j: LogicalIndex): void {
    this.$swap(this.$to_physical(i), this.$to_physical(j))
  }

  public mutate(id: LogicalIndex, mutator: (value: T) => void): void {
    this.$mutate(this.$to_physical(id), mutator)
  }

  public mutate_field<K extends keyof T & string>(index: LogicalIndex, field: K, value: T[K]): void {
    this.$mutate_field(this.$to_physical(index), field, value)
  }

  public remove(id: LogicalIndex): void {
    this.$remove(this.$to_physical(id))
  }

  public remove_range(left: LogicalIndex, right: LogicalIndex): void {
    this.$remove_range(this.$to_physical(left), this.$to_physical(right))
  }

  public abstract for_each(site: (item: T, index: number) => void): void

  public abstract add(value: T): void

  public abstract attach(value: T[]): void

  public abstract clear(): void

  public abstract insert(index: LogicalIndex, value: T): void

  public abstract serialize<R = T>(map: (item: T) => R): R[]

  public abstract deserialize(items: T[]): void

  public abstract get $size(): number

  public get size(): number {
    return this.$size
  }
}