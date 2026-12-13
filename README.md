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

## Why Stillflow?

Most modern UI frameworks either run a Virtual DOM diff on every update or maintain a runtime graph of signals, subscriptions, and effects. **Stillflow eliminates both.**

Its 7-phase AOT compiler (`HIR → MIR → LIR`) analyzes your TSX at build time and emits flat, branchless JavaScript operating directly on baked `<template>` clones and Structure-of-Arrays (SoA) DOM columns:

```js
// Generated AOT bytecode for a list row
patch($i, _dirty, $it) {
  if (_dirty & 262144) __roots[$i].className = $it.selected ? "row selected" : "row";
  if (_dirty & 1)      _c1[$i].data = $it.label;
}
```

### Key Features

1. **Baked `<template>` & SoA DOM Columns** — Static subtrees are hoisted into `cloneNode(true)` templates with `firstChild`/`nextSibling` cursors, while dynamic slots live in flat Structure-of-Arrays columns patched via dirty bitmasks.
2. **Turing-Complete Compile-Time Control Flow** — `<for>`, `<if>/<elif>/<else>`, `<let>`, and recursive components are desugared and inlined with hygienic scoping at build time.
3. **Lexical Scoping, Nested Components & Helper Inlining** — Supports arbitrarily nested local components, closures, local/cross-file helper functions, recursive helpers, and full TypeScript annotation stripping (`unwrap`) inside JSX expressions and handlers.
4. **Keyless Lists via Fenwick Trees (`Flushable`)** — Tracks \(O(\log n)\) structural shifts and bulk updates without string keys or virtual node maps.
5. **Compiler-Driven Event Delegation** — Statically distinguishes bubbling from non-bubbling events at build time, automatically hoisting `<for>` row handlers onto the parent list container to eliminate O(n) `addEventListener` calls.
6. **Explicit Double-Buffered Transactions** — Coalesces bursts of async events into single atomic frames with zero proxy overhead.

## Performance (`js-framework-benchmark`)

| Framework | Weighted GeoMean | Create 1k | Partial Update | Swap Rows | Clear Rows |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `vanillajs` (baseline) | **1.00** | 1.00 | 1.00 | 1.00 | 1.00 |
| **Stillflow v1.3.3** *(local Ryzen 5 3550H)* | **1.05** | 900.1 ms | 37.0 ms | 63.4 ms | 17.7 ms |
| **Stillflow v1.0.5** *(official Krausest run)* | **1.08** | — | — | — | — |
| `solid` *(official Krausest run)* | **1.13** | — | — | — | — |

*(Stillflow v1.3.3 is currently queued in [krausest/js-framework-benchmark#2180](https://github.com)).*

## Code Examples

### 1. Control Flow & Explicit Commit

```tsx
import { runtime } from '@stillflow/engine'

const { $ } = runtime
let count = 0

const render = $(
  <section>
    <h2>Count: {count}</h2>
    <if condition={count > 0}><p>Positive</p></if>
    <else><p>Zero or negative</p></else>
    <button sf:click={[() => { count++; render() }, {}] as const}>Increment</button>
  </section>
)(document.body)

render()
```

### 2. Keyless Lists (`Flushable`) & Allocation-Free Event Tuples

```tsx
import { collections, runtime } from '@stillflow/engine'

const { $, $it, $index } = runtime
const items = collections.Flushable.fenwick<{ id: number; label: string }>()
let seq = 1

const remove = (_: MouseEvent, index: number) => { items.drop(index); sync() }
const append = () => { items.add({ id: seq, label: `Node #${seq++}` }); sync() }

const sync = $(
  <div>
    <button sf:click={[append, {}] as const}>Add Item</button>
    <ul>
      <for select={items}>
        <li>
          {$it.label}
          <button sf:click={[remove, $index] as const}>×</button>
        </li>
      </for>
    </ul>
  </div>
)(document.body)

sync()
```

### 3. Nested Components & Lexical Helpers

```tsx
import { runtime } from '@stillflow/engine'

const { $ } = runtime

function Card(title: string) {
  function Badge(text: string) {
    return <span class="badge">{format(text)}</span>
  }

  function format(raw: string): string {
    return raw.trim().toUpperCase()
  }

  return (
    <article class="card">
      <Badge text={title} />
    </article>
  )
}

const render = $(<Card title="stillflow" />)(document.body)
render()
```

## Compiler Architecture (`HIR → MIR → LIR`)

```text
TSX Source
  └─► 01-00-conversion     AST → HIR, TS type stripping (unwrap), lexical scope tree
        └─► 02-00-semantics  Classify <for>, <if>, <let>, components & bubbling events
              └─► 02-01-analysis   Call graph, recursion detection & dependency dirty masks
                    └─► 03-00-desugaring   Lower to target-agnostic MIR (DesugaringNode)
                          └─► 03-01-inlining     Component/helper expansion & scope resolution
                                └─► 04-00-lowering     Hoist <template> & build SoA DOM columns
                                      └─► 05-00-codegen      Emit flat JS / ISA bytecode
```

## Current Limitations & Roadmap

* **Custom Render Targets (`define_target`):** The `MIR` layer is already target-agnostic; a declarative visitor API (`define_target`) for Canvas, WebGL, and TUI renderers is currently in progress.
* **Dynamic Component Tags (`<Tag />`):** Component tags must be statically resolvable at compile time (use `<if>` / `<elif>` / `<else>` for conditional component switching).

---

## License

[MIT](./LICENSE)
