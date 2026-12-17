import { describe, test } from "vitest"
import { FenwickCollection } from "../../src/stillflow-collection/os-fenwick" // укажи свой путь
import { as_logical } from "@/stillflow-collection/abstract/collection.index"

const _as_logical = as_logical

interface Item {
  id: number
  label: string
}

const make_items = (count: number): Item[] =>
  Array.from({ length: count }, (_, i) => ({ id: i, label: `item_${i}` }))

// Внешний сток (sink), чтобы V8 не вырезал циклы через Dead Code Elimination
let sink = 0

describe("PMA FenwickCollection vs Native Array (1 000 000 элементов)", () => {
  const N = 1_000_000
  const initial = make_items(N)

  test("1. Вставка 2 000 элементов в середину: PMA vs Array.splice", async ({ bench }) => {
    await bench.compare(
      bench("FenwickCollection (PMA)", () => {
        const col = new FenwickCollection<Item>(N)
        col.attach(initial)

        for (let i = 0; i < 2_000; i++) {
          const mid = col.$size >> 1
          col.insert(_as_logical(mid), { id: i, label: "ins" })
        }
        sink ^= col.$size
      }),
      bench("Native Array.splice", () => {
        const arr = initial.slice()

        for (let i = 0; i < 2_000; i++) {
          const mid = arr.length >> 1
          arr.splice(mid, 0, { id: i, label: "ins" })
        }
        sink ^= arr.length
      })
    )
  })

  test("2. Полный проход for_each по разреженному PMA (50% дырок)", async ({ bench }) => {
    const col = new FenwickCollection<Item>(N)
    col.attach(initial)
    col.insert(_as_logical(0), { id: -1, label: "head" })

    for (let i = 0; i < N; i += 2) {
      col.$remove(col.$to_physical(_as_logical(i >> 1)))
    }

    await bench("pma for_each sparse", () => {
      let sum = 0
      col.for_each((item) => {
        sum += item.id
      })
      sink ^= sum
    }).run()
  })

  test("3. 10 000 вызовов $to_physical в разреженном PMA", async ({ bench }) => {
    const col = new FenwickCollection<Item>(N)
    col.attach(initial)
    col.insert(_as_logical(1), { id: -1, label: "mid" })
    const size = col.$size

    await bench("pma $to_physical", () => {
      let acc = 0
      for (let i = 0; i < size; i++) {
        acc += col.$to_physical(_as_logical(i)) as number
      }
      sink ^= acc
    }).run()
  })

  test("4. Fast-path (dense): attach + for_each + clear (10 000)", async ({ bench }) => {
    await bench("dense attach + for_each + clear", () => {
      const col = new FenwickCollection<Item>(N)
      col.attach(initial)

      let sum = 0
      col.for_each((item) => {
        sum += item.id
      })
      col.clear()
      sink ^= sum
    }).run()
  })
})
