import { describe, it, expect } from "vitest"
import { FenwickCollection } from "../../src/stillflow-collection/os-fenwick" // укажи свой путь
import { LogicalIndex, as_logical } from "@/stillflow-collection/abstract/collection.index.js"

interface Item {
  id: number
  label: string
}

function create_rng(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function assert_invariants(col: FenwickCollection<Item>, ref: Item[], context: string): void {
  expect(col.$size, `${context}: size mismatch`).toBe(ref.length)

  const iterated: Item[] = []
  col.for_each((item, idx) => {
    expect(idx, `${context}: for_each index mismatch`).toBe(iterated.length)
    iterated.push(item)
  })

  expect(iterated, `${context}: for_each items mismatch`).toEqual(ref)

  for (let i = 0; i < ref.length; i++) {
    const logical = as_logical(i)
    const phys = col.$to_physical(logical)
    const back_logical = col.$to_logical(phys)

    expect(back_logical, `${context}: bijection broken at logical=${i}, phys=${phys}`).toBe(i)
    expect(col.$at(phys), `${context}: data mismatch at logical=${i}, phys=${phys}`).toEqual(ref[i])
  }
}

describe("FenwickCollection (PMA + Order-Statistics Fenwick Tree)", () => {
  it("выдерживает 1000 вставок подряд в начало списка (insert(0))", () => {
    const col = new FenwickCollection<Item>(16)
    const ref: Item[] = []

    for (let i = 1; i <= 1000; i++) {
      const item = { id: i, label: `head_${i}` }
      col.insert(as_logical(0), item)
      ref.unshift(item)

      if (i % 50 === 0) {
        assert_invariants(col, ref, `insert(0) step=${i}`)
      }
    }

    assert_invariants(col, ref, "insert(0) final")
  })

  it("выдерживает 1000 вставок в конец после перехода в PMA", () => {
    const col = new FenwickCollection<Item>(16)
    const ref: Item[] = []

    // Переводим в PMA одной вставкой в середину
    const init = [{ id: 1, label: "a" }, { id: 2, label: "b" }]
    col.attach(init)
    ref.push(...init)

    col.insert(as_logical(1), { id: 3, label: "mid" })
    ref.splice(1, 0, { id: 3, label: "mid" })

    // Теперь вставляем в хвост PMA
    for (let i = 4; i <= 1000; i++) {
      const item = { id: i, label: `tail_${i}` }
      col.insert(as_logical(ref.length), item)
      ref.push(item)
    }

    assert_invariants(col, ref, "insert(tail) final")
  })

  it("корректно работает при чередовании $remove и insert без shrink()", () => {
    const col = new FenwickCollection<Item>(16)
    const ref: Item[] = Array.from({ length: 100 }, (_, i) => ({ id: i, label: `init_${i}` }))
    col.attach(ref.map((x) => ({ ...x })))

    for (let step = 0; step < 500; step++) {
      if (ref.length > 10 && step % 2 === 0) {
        const idx = step % ref.length
        col.remove(idx as LogicalIndex)
        ref.splice(idx, 1)
      } else {
        const idx = step % (ref.length + 1)
        const item = { id: 10_000 + step, label: `ins_${step}` }
        col.insert(as_logical(idx), item)
        ref.splice(idx, 0, item)
      }
    }

    assert_invariants(col, ref, "remove+insert churn")
  })

  it.each([42, 1337, 99999])("проходит фаззинг на 10 000 случайных операций (seed=%i)", (seed) => {
    const rand = create_rng(seed)
    const rand_int = (max: number) => Math.floor(rand() * max)

    const col = new FenwickCollection<Item>(16)
    let ref: Item[] = []
    let next_id = 1

    const make_item = (): Item => {
      const id = next_id++
      return { id, label: `item_${id}` }
    }

    for (let step = 0; step < 10_000; step++) {
      const roll = rand()
      let op = ""

      if (roll < 0.25) {
        const pos = rand_int(ref.length + 1)
        const item = make_item()
        op = `insert(${pos})`
        col.insert(as_logical(pos), item)
        ref.splice(pos, 0, item)
      } else if (roll < 0.42) {
        const item = make_item()
        op = "add()"
        col.add(item)
        ref.push(item)
      } else if (roll < 0.52) {
        const batch_len = 1 + rand_int(40)
        const batch = Array.from({ length: batch_len }, make_item)
        op = `attach(${batch_len})`
        col.attach(batch)
        ref.push(...batch)
      } else if (roll < 0.72 && ref.length > 0) {
        const pos = rand_int(ref.length)
        op = `$remove(logical=${pos})`
        col.remove(pos as LogicalIndex)
        ref.splice(pos, 1)
      } else if (roll < 0.82 && ref.length > 1) {
        const l = rand_int(ref.length - 1)
        const r = l + rand_int(Math.min(10, ref.length - l))
        const phys_l = l
        const phys_r = r
        op = `$remove_range(logical=[${l}..${r}])`
        col.remove_range(phys_l as LogicalIndex, phys_r as LogicalIndex)
        ref.splice(l, r - l + 1)
      } else if (roll < 0.90 && ref.length > 1) {
        const i = rand_int(ref.length)
        const j = rand_int(ref.length)
        op = `$swap(${i}, ${j})`
        col.$swap(col.$to_physical(as_logical(i)), col.$to_physical(as_logical(j)))
        const tmp = ref[i]
        ref[i] = ref[j]
        ref[j] = tmp
      } else if (roll < 0.96 && ref.length > 0) {
        const pos = rand_int(ref.length)
        const new_label = `upd_${step}`
        op = `$mutate_field(${pos})`
        col.$mutate_field(col.$to_physical(as_logical(pos)), "label", new_label)
        ref[pos].label = new_label
      } else if (roll < 0.985) {
        op = "shrink()"
        col.shrink()
      } else if (roll < 0.995) {
        op = "deserialize(serialize())"
        const snapshot = col.serialize((x) => ({ ...x }))
        col.deserialize(snapshot)
      } else {
        op = "clear()"
        col.clear()
        ref = []
      }

      // Проверяем инварианты каждые 25 шагов (и на первых 200 шагах на каждом шаге)
      if (step < 200 || step % 25 === 0) {
        assert_invariants(col, ref, `seed=${seed} step=${step} (${op})`)
      }
    }

    assert_invariants(col, ref, `seed=${seed} final`)
  })
})
