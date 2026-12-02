import { Delta } from "@/stillflow-collection/abstract/collection.delta"
import { SerializableCollection } from "@/stillflow-collection/abstract/collection.serializable"

export interface Flusher<T> extends SerializableCollection<T> {
  flush(): Delta<T>

  at(id: number): T

  add(value: T): void

  set(id: number, value: T): void

  swap(i: number, j: number): void

  drop(id: number): void

  clear(): void

  mutate(id: number, mutator: (value: T) => void): void

  for_each(site: (item: T, index: number) => void): void

  attach(value: T[]): void

  remove(id: number): void

  remove_range(left: number, right: number): void

  touch(id: number): void

  get size(): number
}