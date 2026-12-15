import { LogicalIndex } from "@/stillflow-collection/abstract/collection.index";

export interface LogicalCollection<T> {
  at(id: LogicalIndex): T

  add(value: T): void

  set(id: LogicalIndex, value: T): void

  swap(i: LogicalIndex, j: LogicalIndex): void

  clear(): void

  mutate(id: LogicalIndex, mutator: (value: T) => void): void

  mutate_field<K extends keyof T & string>(index: LogicalIndex, field: K, value: T[K]): void

  attach(value: T[]): void

  remove(id: LogicalIndex): void

  remove_range(left: LogicalIndex, right: LogicalIndex): void

  get size(): number
}