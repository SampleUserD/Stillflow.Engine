# Stillflow

[![npm](https://img.shields.io/npm/v/@stillflow/engine)](https://npmjs.com/package/@stillflow/engine)
[![size](https://img.shields.io/bundlephobia/minzip/@stillflow/engine)](https://bundlephobia.com/package/@stillflow/engine)
[![deps](https://img.shields.io/badge/dependencies-0-brightgreen)](https://npmgraph.js.org/?q=@stillflow/engine)
[![license](https://img.shields.io/npm/l/@stillflow/engine)](./LICENSE)

A headless, transactional TypeScript UI engine with a 7-phase AOT TSX compiler — zero runtime signals, zero VDOM, `~5 kB` gzipped.

> **[Try the Live Interactive Playground on GitHub Pages →](https://sampleuserd.github.io/Stillflow.Engine/)**

---

## Installation

Scaffold a new project (`npm`, `pnpm`, `yarn`, or `bun`):

```bash
npm create stillflow-engine my-app
cd my-app
npm install
npm run dev
```

Or add the engine to an existing Vite + TypeScript project:

```bash
npm install @stillflow/engine
```

### Vite & TypeScript Setup

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { stillflow_plugin } from '@stillflow/engine/vite'
import { dom } from '@stillflow/engine/vms'

export default defineConfig({
  plugins: [stillflow_plugin({ targets: { 0: dom } })]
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

### 1. Conditional Rendering & Explicit Updates

```tsx
import { runtime } from '@stillflow/engine'

const { $ } = runtime
let count = 0

const update = $(
  <main>
    <h1>Count: {count}</h1>
    <if when={count > 0}><p>Positive</p></if>
    <else><p>Zero or negative</p></else>
    <button sf:click={[() => { count++; update() }, {}] as const}>+1</button>
  </main>
)(document.body)
```

### 2. High-Speed Lists (`<for>`) & Fenwick Collections

```tsx
import { collections, runtime } from '@stillflow/engine'

const { $, $it, $index } = runtime
const items = collections.Flushable.fenwick<{ id: number; label: string }>()
let seq = 1

const update = $(
  <section>
    <button sf:click={[() => { items.push({ id: seq++, label: `Node #${seq}` }); update() }, {}]}>
      Add
    </button>
    <ul>
      <for select={items}>
        <li>
          <span>{$it.label}</span>
          <button sf:click={[() => { items.drop($index); update() }, {}]}>×</button>
        </li>
      </for>
    </ul>
  </section>
)(document.body)
```

---

## What the AOT Compiler Emits

For homogeneous lists, the 7-phase compiler bakes static templates (`cloneNode(true)`), extracts **Structure-of-Arrays (SoA)** DOM columns (`__roots`, `_c1.._c4`), and emits direct bitmask dirty checks (`_dirty & mask`):

```js
// Generated AOT bytecode for a list row
patch($i, _dirty,$it) {
  if (_dirty & 262144) __roots[$i].className = fs.is_selected($it.id) ? "row selected" : "row";
  if (_dirty & -1) _c1[$i].className = $it.type === "folder" ? "badge badge-folder" : "badge badge-file";
  if (_dirty & -1) _c2[$i].data = $it.type === "folder" ? "DIR" : "FILE";
  if (_dirty & -1) _c3[$i].data = $it.name;
  if (_dirty & -1) _c4[$i].data = $it.size;
}
```

When dynamic branching or deep recursion requires it, the compiler automatically falls back to **Array-of-Structures (AoS)** closures without losing template baking.

---

## Philosophy & Architecture

* **AOT over Runtime Reactive Graphs:** Dependency analysis, component inlining, slots, and control flow are resolved at build time. Components are compile-time macros—they have zero runtime instances or lifecycle hooks.
* **Dumb View Macros, Smart Controllers:** Business logic and lifecycle live in controllers and bidirectional IR projections (`Ref`, `Backref`, `Link`, `Local`, `Is`) over a double-buffered `Kernel`.
* **Explicit Transactions & Pluggable Scheduling:** Mutations accumulate in double-buffered queues and apply atomically on `commit()`. Synchronous by default, or plug in `requestAnimationFrame` / `queueMicrotask` for tear-free 60/120 FPS rendering.
* **Orthogonal & Optional Layers:** Every layer is decoupled—use the AOT JSX compiler (`$`) alone, run the transactional `Kernel` in a Worker/Canvas engine without DOM, or use `Flushable` Fenwick collections standalone.
* **Focused, Not General-Purpose:** Stillflow is not trying to replace general-purpose ecosystems like React, Vue, or Angular. It is built specifically for **data-intensive interfaces**—node-based visual editors, live dashboards, and deeply nested interactive trees.

---

## Key Features

* **7-Phase AOT TSX Pipeline:** Static dependency analysis, aggressive component inlining, and dead-code elimination.
* **Keyless List Reconciliation via Fenwick Trees:** `Flushable` collections backed by resizable Fenwick trees track $O(\log n)$ index shifts and structural deltas (`add`, `remove`, `swap`, `clear`) without `key` attributes.
* **Control Flow & Hygienic `<let>`:** Native `<for>`, `<if>`, `<elif>`, and `<else>` directives plus sequential `<let>` bindings with shadowing and JSX values.
* **Direct & Mutual Recursion:** Full support for recursive component trees (`A -> B -> A`) and dynamic structural mutations at arbitrary depth.
* **Zero-Cost Slots:** Pass JSX fragments directly into component props with zero runtime overhead.
* **Module Resolution & Free Tree-Shaking:** Supports named/default imports and exports, barrel re-exports (`export * from ...`), extensionless imports, and `node_modules` resolution.

---

## Performance (`js-framework-benchmark`)

Local measurements on an **AMD Ryzen 5 3550H** (under standard 4x CPU slowdown):

| Version | Weighted Geometric Mean | `create 10k rows` | `clear rows` | `swap rows` | `select row` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `vanillajs` (baseline) | `1.01` | `873.5 ms` | `37.5 ms` | `61.4 ms` | `15.5 ms` |
| **Stillflow `v1.3.3`** | **`1.05`** | **`900.1 ms`** | **`37.0 ms`** | **`63.4 ms`** | **`17.7 ms`** |
| Stillflow `v1.1.2` | `1.07` | `931.0 ms` | `38.1 ms` | `64.7 ms` | `19.4 ms` |
| Stillflow `v1.0.6` | `1.11` | `1011.3 ms` | `38.9 ms` | `66.2 ms` | `20.1 ms` |

---

## Current Limitations & Roadmap

* **Cross-file function inlining (Current Limitation):** Cross-file AOT optimization currently applies only to JSX components. Plain helper functions or event handlers defined outside components are not inlined across module boundaries yet (wire handlers via inline arrows, tuples, or controller methods).
* **True Multi-Target Rendering (Upcoming):** Compile-time target switching via `define_target` and `<target id={...}>`, letting a single `commit()` drive DOM UI alongside Canvas/WebGL scenes with zero runtime renderer abstraction.

---

## License

[MIT](./LICENSE)
