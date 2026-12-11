// tests/compiler/let-scope.test.tsx
import { describe, it, expect, beforeEach } from 'vitest'
import { runtime } from '@/index'

const { $ } = runtime

function Badge(value: number) {
  return <span class="badge">{value * 2}</span>
}

describe('<let> macro inlining and lexical scoping', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('supports sequential bindings, JSX values, nested scopes, and reactive updates', () => {
    let base = 10
    let x = 0, y = 0, m = 0, z = 0

    const patch = $(
      <let x={base} y={50} z={<Badge value={y + y} />}>
        <let m={500}>
          <div id="sum">{x} + {y} + {m} = {x + y + m}</div>
          <div id="jsx">{z} + {m} = {m + 200}</div>
        </let>
      </let>
    )(document.body)

    patch()

    expect(document.getElementById('sum')?.textContent).toBe('10 + 50 + 500 = 560')
    expect(document.querySelector('#jsx .badge')?.textContent).toBe('200')
    expect(document.getElementById('jsx')?.textContent).toBe('200 + 500 = 700')

    // Проверяем реактивное обновление при изменении внешней переменной base
    base = 25
    patch()

    expect(document.getElementById('sum')?.textContent).toBe('25 + 50 + 500 = 575')
  })

  it('isolates inner <let> bindings so they do not leak to outer or sibling scopes', () => {
    let a = 0, b = 0

    const patch = $(
      <let a={1}>
        <let a={2} b={10}>
          <span id="inner">{a + b}</span>
        </let>
        <span id="outer">{a}</span>
      </let>
    )(document.body)

    patch()

    expect(document.getElementById('inner')?.textContent).toBe('12')
    expect(document.getElementById('outer')?.textContent).toBe('1')
  })
})
