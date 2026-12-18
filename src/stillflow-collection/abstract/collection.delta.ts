import { LogicalIndex, PhysicalIndex } from "@/stillflow-collection/abstract/collection.index"

export type Delta<T> = {
  addes: number,
  swaps: Map<LogicalIndex, LogicalIndex>,
  insert_ids: LogicalIndex[],
  insert_items: T[]
  insert_keys: PhysicalIndex[],
  update_ids: LogicalIndex[],
  update_items: T[]
  update_keys: string[]
  removes: Set<LogicalIndex>,
  replaces: boolean,
  clears: boolean
}

export function clear_delta<T>(delta: Delta<T>): void {
  delta.addes = 0
  delta.insert_keys.length = 0
  delta.insert_ids.length = 0
  delta.insert_items.length = 0
  delta.update_ids.length = 0
  delta.update_items.length = 0
  delta.update_keys.length = 0
  delta.swaps.clear()
  delta.removes.clear()
  delta.replaces = false
  delta.clears = false
}