import { LogicalIndex, PhysicalIndex, as_logical, as_physical } from "@/stillflow-collection/abstract/collection.index.js"
import { GleeCollection } from "@/stillflow-collection/abstract/collection.glee.js"
import { Fenwick } from "./utilities/fenwick-tree.js"

export class FenwickCollection<T> extends GleeCollection<T> {
  private static GROW = 2
  private static LEAF_SIZE = 16

  private _tree: Fenwick
  private _bits: Uint32Array
  private _data: T[]

  // Таблица трансляции стабильных ключей (Handle <-> PMA Slot)
  private _h2s: Int32Array
  private _s2h: Int32Array
  private _next_handle: number = 0

  private _sparse: boolean = false
  private _has_holes: boolean = false // Флаг дырок в плотном режиме (до перехода в PMA)
  private _shift: number = 0
  private _count: number = 0

  public constructor(private _capacity: number = 16, private _sparse_threshold: number = 16) {
    super()

    let cap = FenwickCollection.LEAF_SIZE

    while (cap < _capacity) {
      cap *= 2
    }

    this._capacity = cap
    this._data = new Array<T>()
    this._tree = new Fenwick(cap)
    this._bits = new Uint32Array((cap + 31) >> 5)
    this._h2s = new Int32Array(cap).fill(-1)
    this._s2h = new Int32Array(cap).fill(-1)
  }

  private _has(slot: number): boolean {
    return (this._bits[slot >> 5] & (1 << (slot & 31))) !== 0
  }

  private _set_bit(slot: number): void {
    this._bits[slot >> 5] |= 1 << (slot & 31)
  }

  private _clear_bit(slot: number): void {
    this._bits[slot >> 5] &= ~(1 << (slot & 31))
  }

  private _ensure_handle_capacity(min_handles: number): void {
    if (min_handles <= this._h2s.length) return

    let next_len = this._h2s.length * 2

    while (next_len < min_handles) {
      next_len *= 2
    }

    const next_h2s = new Int32Array(next_len).fill(-1)
    next_h2s.set(this._h2s)
    this._h2s = next_h2s
  }

  private _ensure_slot_capacity(min_slots: number): void {
    if (min_slots <= this._s2h.length) {
      return
    }

    let next_len = this._s2h.length * 2

    while (next_len < min_slots) {
      next_len *= 2
    }

    const next_s2h = new Int32Array(next_len).fill(-1)
    next_s2h.set(this._s2h)
    this._s2h = next_s2h

    const next_bits = new Uint32Array((next_len + 31) >> 5)
    next_bits.set(this._bits)
    this._bits = next_bits

    // Перестраиваем Fenwick-дерево с сохранением всех уже установленных битов!
    this._tree = new Fenwick(next_len)

    for (let i = 0; i < next_len; i++) {
      if (this._has(i)) {
        this._tree.add(i, 1)
      }
    }
  }


  private _bind(handle: number, slot: number): void {
    this._h2s[handle] = slot
    this._s2h[slot] = handle
  }

  private _move_slot(from_slot: number, to_slot: number): void {
    const handle = this._s2h[from_slot]
    this._data[to_slot] = this._data[from_slot]
    this._s2h[from_slot] = -1
    this._bind(handle, to_slot)
  }

  /**
   * Переводит коллекцию из плотного режима (возможно с дырками после $remove) в PMA.
   * Все выданные ранее handles сохраняют привязку к своим элементам!
   */
  private _to_sparse(): void {
    const count = this._count
    const raw_len = this._data.length - this._shift

    let new_cap = FenwickCollection.LEAF_SIZE
    const factor = count >= this._sparse_threshold ? 2 : 1.25

    while (new_cap < count * factor) {
      new_cap *= 2
    }

    // Собираем живые пары [handle, value] в порядке их следования
    const live_vals = new Array<T>(count)
    const live_handles = new Int32Array(count)
    let write = 0

    for (let i = 0; i < raw_len; i++) {
      if (!this._has_holes || this._has(i)) {
        live_vals[write] = this._data[i + this._shift]
        live_handles[write] = i // В плотном режиме handle === i
        write++
      }
    }

    this._capacity = new_cap
    this._data = new Array<T>(new_cap)
    this._bits = new Uint32Array((new_cap + 31) >> 5)
    this._tree = new Fenwick(new_cap)
    this._ensure_handle_capacity(Math.max(this._next_handle, raw_len))
    this._h2s.fill(-1)
    this._s2h = new Int32Array(new_cap).fill(-1)

    if (count > 0) {
      const stride = new_cap / count

      for (let i = 0; i < count; i++) {
        const target = Math.floor(i * stride)
        const handle = live_handles[i]

        this._data[target] = live_vals[i]
        this._set_bit(target)
        this._tree.add(target, 1)
        this._bind(handle, target)
      }
    }

    this._shift = 0
    this._has_holes = false
    this._sparse = true
  }

  private _window_count(start: number, size: number): number {
    const end = start + size - 1
    return this._tree.count(end) - (start > 0 ? this._tree.count(start - 1) : 0)
  }

  private _rebalance(pos: number, is_insert: boolean): boolean {
    const max_height = Math.log2(this._capacity / FenwickCollection.LEAF_SIZE)
    let height = 0
    let win_size = FenwickCollection.LEAF_SIZE
    let win_start = pos & ~(win_size - 1)

    while (win_size <= this._capacity) {
      const items = this._window_count(win_start, win_size)
      const density = (is_insert ? items + 1 : items) / win_size

      const ratio = max_height > 0 ? height / max_height : 0
      const max_d = 0.9375 - 0.1875 * ratio
      const min_d = 0.125 + 0.125 * ratio

      const ok = is_insert ? density <= max_d : density >= min_d

      if (ok) {
        if (height > 0) {
          this._redistribute(win_start, win_size, items)
        }
        return false
      }

      height++
      win_size <<= 1
      win_start = pos & ~(win_size - 1)
    }

    return true
  }

  private _redistribute(start: number, size: number, items: number): void {
    if (items === 0) return

    const temp_vals = new Array<T>(items)
    const temp_handles = new Int32Array(items)
    let write = 0

    for (let i = start, end = start + size; i < end; i++) {
      if (this._has(i)) {
        temp_vals[write] = this._data[i]
        temp_handles[write] = this._s2h[i]
        write++

        this._data[i] = undefined as unknown as T
        this._s2h[i] = -1
        this._clear_bit(i)
        this._tree.add(i, -1)
      }
    }

    const stride = size / items

    for (let i = 0; i < items; i++) {
      const target = start + Math.floor(i * stride)
      this._data[target] = temp_vals[i]
      this._bind(temp_handles[i], target)
      this._set_bit(target)
      this._tree.add(target, 1)
    }
  }

  private _make_hole(pos: number): number {
    const leaf_start = pos & ~(FenwickCollection.LEAF_SIZE - 1)
    const leaf_end = leaf_start + FenwickCollection.LEAF_SIZE

    let right_hole = -1
    for (let i = pos; i < leaf_end; i++) {
      if (!this._has(i)) {
        right_hole = i
        break
      }
    }

    if (right_hole !== -1) {
      if (right_hole > pos) {
        // Сдвигаем справа налево, обновляя маппинг handle <-> slot
        for (let i = right_hole - 1; i >= pos; i--) {
          this._move_slot(i, i + 1)
        }
        this._clear_bit(pos)
        this._tree.add(pos, -1)
        this._set_bit(right_hole)
        this._tree.add(right_hole, 1)
      }
      return pos
    }

    let left_hole = -1
    for (let i = pos - 1; i >= leaf_start; i--) {
      if (!this._has(i)) {
        left_hole = i
        break
      }
    }

    const target = pos - 1
    for (let i = left_hole + 1; i < pos; i++) {
      this._move_slot(i, i - 1)
    }
    this._clear_bit(target)
    this._tree.add(target, -1)
    this._set_bit(left_hole)
    this._tree.add(left_hole, 1)

    return target
  }

  private _make_tail_hole(): number {
    const last = this._capacity - 1
    if (!this._has(last)) {
      return last
    }

    const leaf_start = last & ~(FenwickCollection.LEAF_SIZE - 1)
    let left_hole = -1
    for (let i = last - 1; i >= leaf_start; i--) {
      if (!this._has(i)) {
        left_hole = i
        break
      }
    }

    for (let i = left_hole + 1; i <= last; i++) {
      this._move_slot(i, i - 1)
    }

    this._clear_bit(last)
    this._tree.add(last, -1)
    this._set_bit(left_hole)
    this._tree.add(left_hole, 1)

    return last
  }

  private _grow(min_items: number = this._count + 1): void {
    const old_cap = this._capacity
    let new_cap = old_cap * FenwickCollection.GROW
    while (min_items / new_cap > 0.75) {
      new_cap *= FenwickCollection.GROW
    }

    const temp_vals = new Array<T>(this._count)
    const temp_handles = new Int32Array(this._count)
    let write = 0

    for (let i = 0; i < old_cap; i++) {
      if (this._has(i)) {
        temp_vals[write] = this._data[i]
        temp_handles[write] = this._s2h[i]
        write++
      }
    }

    this._capacity = new_cap
    this._data = new Array<T>(new_cap)
    this._bits = new Uint32Array((new_cap + 31) >> 5)
    this._tree = new Fenwick(new_cap)
    this._s2h = new Int32Array(new_cap).fill(-1)

    if (this._count > 0) {
      const stride = new_cap / this._count
      for (let i = 0; i < this._count; i++) {
        const target = Math.floor(i * stride)
        this._data[target] = temp_vals[i]
        this._bind(temp_handles[i], target)
        this._set_bit(target)
        this._tree.add(target, 1)
      }
    }
  }

  private _resolve_slot(handle: PhysicalIndex): number {
    return this._sparse ? this._h2s[handle] : (handle as number) + this._shift
  }

  private _find_slot_by_logical(logical_id: LogicalIndex): number {
    let slot = 0
    let sum_present = 0

    for (let bit = this._capacity >> 1; bit > 0; bit >>= 1) {
      const next = slot + bit
      if (next <= this._capacity) {
        const next_present = sum_present + this._tree.at(next)
        if (next_present <= logical_id) {
          slot = next
          sum_present = next_present
        }
      }
    }

    return slot
  }

  public $to_logical(index: PhysicalIndex): LogicalIndex {
    if (!this._sparse) {
      if (!this._has_holes) {
        return as_logical(index)
      }
      return as_logical(index > 0 ? this._tree.count(index - 1) : 0)
    }

    const slot = this._h2s[index]

    return as_logical(slot > 0 ? this._tree.count(slot - 1) : 0)
  }

  public $to_physical(id: LogicalIndex): PhysicalIndex {
    if (!this._sparse) {
      if (!this._has_holes) {
        return as_physical(id)
      }

      return as_physical(this._find_slot_by_logical(id))
    }

    const slot = this._find_slot_by_logical(id)

    return as_physical(this._s2h[slot])
  }

  public $at(id: PhysicalIndex): T {
    return this._data[this._resolve_slot(id)]
  }

  public $set(id: PhysicalIndex, value: T): void {
    this._data[this._resolve_slot(id)] = value
  }

  public $swap(i: PhysicalIndex, j: PhysicalIndex): void {
    const slot_i = this._resolve_slot(i)
    const slot_j = this._resolve_slot(j)
    const temporary = this._data[slot_i]

    this._data[slot_i] = this._data[slot_j]
    this._data[slot_j] = temporary
  }

  public $mutate(index: PhysicalIndex, mutator: (value: T) => void): void {
    mutator(this._data[this._resolve_slot(index)])
  }

  public $mutate_field<K extends keyof T & string>(index: PhysicalIndex, field: K, value: T[K]): void {
    this._data[this._resolve_slot(index)][field] = value
  }

  public $remove(id: PhysicalIndex): void {
    if (!this._sparse) {
      const slot = id as number
      const raw_len = this._data.length - this._shift

      // Fast-path: удаление последнего элемента без создания дырок
      if (!this._has_holes && slot === raw_len - 1) {
        this._data.pop()
        this._count--
        return
      }

      // Лениво инициализируем _bits и _tree только при первой дырке в плотном режиме
      if (!this._has_holes) {
        this._ensure_slot_capacity(this._capacity)
        this._bits.fill(0)
        this._tree = new Fenwick(this._capacity)

        for (let i = 0; i < raw_len; i++) {
          this._set_bit(i)
          this._tree.add(i, 1)
        }

        this._has_holes = true
      }

      if (this._has(slot)) {
        this._clear_bit(slot)
        this._data[slot + this._shift] = undefined as unknown as T
        this._tree.add(slot, -1)
        this._count--
      }

      return
    }

    const slot = this._h2s[id]

    if (slot >= 0 && this._has(slot)) {
      this._h2s[id] = -1
      this._s2h[slot] = -1
      this._clear_bit(slot)
      this._data[slot] = undefined as unknown as T
      this._tree.add(slot, -1)
      this._count--
    }
  }

  public $remove_range(left: PhysicalIndex, right: PhysicalIndex): void {
    if (left > right) return

    for (let index = left; index <= right; index++) {
      this.$remove(index)
    }
  }

  public clear(): void {
    this._data.length = 0
    this._shift = 0
    this._count = 0
    this._next_handle = 0
    this._sparse = false
    this._has_holes = false
  }

  public shrink(): void {
    if (!this._sparse) {
      if (this._has_holes) {
        const raw_len = this._data.length - this._shift
        let write = 0

        for (let read = 0; read < raw_len; read++) {
          if (this._has(read)) {
            this._data[write++] = this._data[read + this._shift]
          }
        }

        this._data.length = write
        this._shift = 0
        this._has_holes = false
      } else if (this._shift !== 0) {
        this._data.copyWithin(0, this._shift)
        this._data.length -= this._shift
        this._shift = 0
      }

      this._next_handle = this._count

      return
    }

    let write = 0

    for (let read = 0; read < this._capacity; read++) {
      if (this._has(read)) {
        this._data[write++] = this._data[read]
      }
    }

    this._data.length = write
    this._shift = 0
    this._next_handle = write
    this._sparse = false
    this._has_holes = false
  }

  public add(value: T): void {
    if (!this._sparse) {
      const len = this._data.push(value)
      const slot = len - 1 - this._shift
      this._count++
      this._next_handle = slot + 1

      if (len - this._shift > this._capacity) {
        this._capacity *= FenwickCollection.GROW
      }

      if (this._has_holes) {
        this._ensure_slot_capacity(this._capacity)
        this._set_bit(slot)
        this._tree.add(slot, 1)
      }

      return
    }

    this.insert(as_logical(this._count), value)
  }

  public attach(values: T[]): void {
    const add_len = values.length
    if (add_len === 0) return

    if (!this._sparse) {
      const start_slot = this._data.length - this._shift
      for (let i = 0; i < add_len; i++) {
        this._data.push(values[i])
      }
      this._count += add_len

      this._next_handle = start_slot + add_len

      while (this._data.length - this._shift > this._capacity) {
        this._capacity *= FenwickCollection.GROW
      }

      if (this._has_holes) {
        this._ensure_slot_capacity(this._capacity)
        for (let i = 0; i < add_len; i++) {
          this._set_bit(start_slot + i)
          this._tree.add(start_slot + i, 1)
        }
      }
      return
    }

    const total = this._count + add_len

    if (total / this._capacity > 0.75) {
      this._grow(total)
    }

    const temp_vals = new Array<T>(total)
    const temp_handles = new Int32Array(total)
    let write = 0

    for (let i = 0; i < this._capacity; i++) {
      if (this._has(i)) {
        temp_vals[write] = this._data[i]
        temp_handles[write] = this._s2h[i]
        write++
        this._data[i] = undefined as unknown as T
        this._s2h[i] = -1
        this._clear_bit(i)
        this._tree.add(i, -1)
      }
    }

    this._ensure_handle_capacity(this._next_handle + add_len)

    for (let i = 0; i < add_len; i++) {
      temp_vals[write] = values[i]
      temp_handles[write] = this._next_handle++
      write++
    }

    this._count = total
    const stride = this._capacity / total

    for (let i = 0; i < total; i++) {
      const target = Math.floor(i * stride)
      this._data[target] = temp_vals[i]
      this._bind(temp_handles[i], target)
      this._set_bit(target)
      this._tree.add(target, 1)
    }
  }

  public insert(index: LogicalIndex, value: T): void {
    if (!this._sparse && index >= this._count) {
      this.add(value)
      return
    }

    if (!this._sparse) {
      this._to_sparse()
    }

    const is_tail = index >= this._count

    const compute_pos = (): number => {
      if (!is_tail) {
        return this._find_slot_by_logical(index)
      }

      const last = this._count > 0 ? this._find_slot_by_logical(as_logical(this._count - 1)) : -1
      return last >= 0 ? Math.min(this._capacity - 1, last + 1) : 0
    }

    let pos = compute_pos()

    if (this._rebalance(pos, true)) {
      this._grow()
    }

    pos = compute_pos()

    const target = (is_tail && this._count > 0 && this._has(this._capacity - 1))
      ? this._make_tail_hole()
      : this._make_hole(pos)

    const handle = this._next_handle++
    this._ensure_handle_capacity(handle + 1)

    this._data[target] = value
    this._bind(handle, target)
    this._set_bit(target)
    this._tree.add(target, 1)
    this._count++
  }

  public for_each(site: (item: T, index: number) => void): void {
    if (!this._sparse) {
      if (!this._has_holes) {
        for (let index = this._shift, size = this._data.length; index < size; index++) {
          site(this._data[index], index - this._shift)
        }
        return
      }

      let logical = 0
      const raw_len = this._data.length - this._shift
      for (let i = 0; i < raw_len; i++) {
        if (this._has(i)) {
          site(this._data[i + this._shift], logical++)
        }
      }
      return
    }

    let logical = 0
    const words = (this._capacity + 31) >> 5

    for (let w = 0; w < words; w++) {
      let word = this._bits[w]
      if (word === 0) continue

      const base = w << 5

      while (word !== 0) {
        const bit = 31 - Math.clz32(word & -word)
        site(this._data[base + bit], logical++)
        word &= word - 1
      }
    }
  }

  public override remove_range(left: LogicalIndex, right: LogicalIndex): void {
    if (left > right) {
      return
    }

    for (let i = right as number; i >= (left as number); i--) {
      this.remove(as_logical(i))
    }
  }

  public serialize<R = T>(map: (item: T) => R): R[] {
    this.shrink()

    const result = new Array<R>(this._count)

    for (let index = 0; index < this._count; index++) {
      result[index] = map(this._data[index])
    }

    return result
  }

  public deserialize(items: T[]): void {
    this.clear()
    this.attach(items)
  }

  public get $size(): number {
    return this._count
  }

  public get $capacity(): number {
    return this._capacity
  }
}
