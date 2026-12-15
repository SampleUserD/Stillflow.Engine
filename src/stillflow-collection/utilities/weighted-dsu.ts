export class WeightedDSU {
  private _parent: Int32Array
  private _weight: Int32Array

  public constructor(
    private _size: number,
    old_parent: Int32Array = new Int32Array(0),
    old_weight: Int32Array = new Int32Array(0)
  ) {
    this._parent = new Int32Array(this._size + 1)
    this._weight = new Int32Array(this._size + 1)

    this._parent.set(old_parent)
    this._weight.set(old_weight)

    for (let index = old_parent.length; index <= this._size; index++) {
      this._parent[index] = index
      this._weight[index] = 0
    }
  }

  public find(index: number): number {
    if (index > this._size) {
      throw new Error(`Index ${index} out of bounds (size: ${this._size})`)
    }

    // 1. Ищем корень и накапливаем суммарный потенциал до корня
    let root = index
    let total_weight = 0

    while (this._parent[root] !== root) {
      total_weight += this._weight[root]
      root = this._parent[root]
    }

    // 2. Сжимаем путь и пересчитываем потенциалы относительно корня
    let current = index

    while (this._parent[current] !== root) {
      const next = this._parent[current]
      const w = this._weight[current]

      this._parent[current] = root
      this._weight[current] = total_weight

      total_weight -= w
      current = next
    }

    return root
  }

  // Возвращает накопленный сдвиг (потенциал) элемента относительно корня компоненты
  public offset(index: number): number {
    this.find(index)
    return this._weight[index]
  }

  // Объединяет x с y так, что потенциал(x) - потенциал(y) = delta
  public union(x: number, y: number, delta: number): void {
    const root_x = this.find(x)
    const root_y = this.find(y)

    if (root_x !== root_y) {
      this._parent[root_x] = root_y
      this._weight[root_x] = this._weight[y] - this._weight[x] + delta
    }
  }

  public mark(left: number, right: number): void {
    let current = this.find(left)

    while (current <= right) {
      const next = this.find(current + 1)

      this._parent[current] = next
      this._weight[current] = this._weight[current + 1] - this._weight[current] + 1

      current = next
    }
  }

  public is_marked(index: number): boolean {
    return this.find(index) !== index
  }

  public grow(length: number): WeightedDSU {
    return new WeightedDSU(this._size + length, this._parent, this._weight)
  }

  public get size() {
    return this._size
  }
}
