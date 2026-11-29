import { Serializable } from "@/stillflow-collection/index"

export type Serialized<T> =
  T extends Serializable<infer U>
  ? Serialized<U>[]
  : T extends Map<infer K, infer V>
  ? K extends string | number
  ? Record<K, Serialized<V>>
  : never
  : T extends (infer U)[]
  ? Serialized<U>[]
  : T extends Function
  ? never
  : T extends object
  ? { [K in keyof T as T[K] extends Function ? never : K]: Serialized<T[K]> }
  : T