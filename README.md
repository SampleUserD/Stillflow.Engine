# Stillflow

[![npm version](https://img.shields.io/npm/v/@stillflow/engine)](https://www.npmjs.com/package/@stillflow/engine)
[![bundle size](https://img.shields.io/bundlephobia/minzip/@stillflow/engine)](https://bundlephobia.com/package/@stillflow/engine)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](https://npmgraph.js.org/?q=@stillflow/engine)
[![license](https://img.shields.io/npm/l/@stillflow/engine)](./LICENSE)
[![CI](https://github.com/SampleUserD/Stillflow.Engine/actions/workflows/ci.yml/badge.svg)](https://github.com/SampleUserD/Stillflow.Engine/actions/workflows/ci.yml)

A headless, transaction-based UI engine with AOT compilation, designed for predictable performance and minimal memory overhead (<3.5 kB gzipped, zero runtime dependencies).

---

## Why Stillflow?

Built to achieve explicit control over the application lifecycle with predictable performance and out-of-the-box serializable state, Stillflow **does not use a Virtual DOM**. Instead of unpredictable $O(n)$ VDOM diffing, it compiles JSX ahead-of-time into flat bytecode instructions and updates the DOM directly through atomic transactions.

---

## Philosophy

$$\text{UI} = \text{State} + \text{Projections} + \text{Bindings} + \text{Feedback Loop}$$

* **UI is a subset of State:** Real applications deal with user and document events (`click`, `input`, `load`, etc.), meaning state cannot be fully reconstructed from the UI alone.
* **Map-State as a Single Source of Truth:** Global state is modeled as a clean, serializable structure ("map-state") free of symbols, functions, or opaque class instances.
* **Explicit Reactivity over Implicit Magic:** Stillflow uses an explicit `commit()` boundary where mutations accumulate in double-buffered queues and apply atomically.

---

## Key Features

1. **AOT Compilation & Bytecode IR** — Compiles JSX inside the `$()` entry point into flat bytecode instructions at build time.
2. **Transactional Kernel** — Explicit `commit()`, double-buffered delta queues, and atomic updates.
3. **Keyless List Reconciliation via Fenwick Trees** — Built-in `Flushable` collections backed by resizable `Int32Array` Fenwick trees map logical indices to physical DOM nodes in $O(\log n)$ time.
4. **Headless Core** — Completely decoupled from the DOM to target custom renderers.
5. **Type-Safe JSX** — Full TypeScript inference and autocomplete for DOM properties and directives.

---

## Installation

```bash
npm install @stillflow/engine
```

### Vite & TypeScript Setup

Configure Vite with the Stillflow AOT compiler plugin and point TypeScript JSX to `@stillflow/engine`:

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { stillflow_plugin } from '@stillflow/engine/vite'
import { dom } from '@stillflow/engine/vms'

export default defineConfig({
  plugins: [
    stillflow_plugin({
      targets: {
        0: dom
      }
    })
  ]
})
```

```json
{
  "compilerOptions": {
    "moduleResolution": "bundler",
    "jsx": "preserve",
    "jsxImportSource": "@stillflow/engine"
  }
}
```

---

## Quick Start

> **[Try the Live Interactive Playground on GitHub Pages →](https://sampleuserd.github.io/Stillflow.Engine/)**


### 1. Basic Counter & Conditional Rendering

Wrap your JSX tree in `$()` to compile it into direct DOM operations, and trigger updates explicitly via a commit function:

```tsx
import { runtime } from '@stillflow/engine'

const { $ } = runtime

let count = 0

const update = $(
  <main>
    <h1>Count: {count}</h1>
    <if cond={count > 0}>
      <p>Positive value</p>
    </if>
    <else>
      <p>Zero or negative</p>
    </else>
    <button sf:click={[() => { count++; update() }, {}] as const}>
      Increment
    </button>
  </main>
)(document.body)
```

### 2. High-Speed Lists (`<for>`) & Zero-Closure Event Tuples

Use `FlushableCollection` for $O(\log n)$ list operations and pass `[handler, item]` tuples to `sf:*` events to avoid per-row closure allocations:

```tsx
import { collections, runtime } from '@stillflow/engine'

const { $, $index } = runtime

interface Task {
  id: number
  title: string
}

const tasks = collections.Flushable.fenwick<Task>()
let next_id = 1

const remove_task = (index: number) => {
  tasks.drop(index)
  update()
}

const add_task = () => {
  tasks.push({ id: next_id++, title: `Task #${next_id}` })
  update()
}

const update = $(
  <section>
    <button sf:click={[add_task, {}]}>Add Task</button>
    <ul>
      <for select={tasks}>
        <li>
          <span>{$it.title}</span>
          <button sf:click={[remove_task, $index]}>×</button>
        </li>
      </for>
    </ul>
  </section>
)(document.body)
```

---

## License

[MIT](./LICENSE)
