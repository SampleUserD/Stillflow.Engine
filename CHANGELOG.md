# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog (keepachangelog.com),
and this project adheres to Semantic Versioning (semver.org).

## 1.0.0 - 2026-11-28

### Added
- **Multi-Pass AOT Compiler (`stillflow.engine/vite`):** Compiles JSX inside `$()` into flat integer bytecode instructions at build time with lexical scope resolution (`SymbolScope`), 32-bit `__dirty` bitmasks, and direct slot addressing (`__s0`, `__s1`, ...) without runtime `firstChild`/`nextSibling` DOM traversal.
- **Control Flow & List Directives:** Built-in support for `<if>`, `<elif>`, `<else>`, `<for select={...}>`, recursive component calls, and zero-closure delegated event tuples (`sf:click={[handler, $it]}`).
- **Transactional State Kernel:** Explicit `Kernel` and `Buffer` abstractions with atomic `commit()`, lifecycle hooks (`before`/`after`), re-entrancy protection, and `entries()`/`from_entries()` support on `AbstractState`.
- **Keyless Collections:** `FlushableCollection` with double-buffered `Delta<T>` queues backed by resizable `Int32Array` Fenwick trees (`FlushableCollection.fenwick()`) for $O(\log n)$ index mapping and flat arrays (`FlushableCollection.array()`).
- **Format-Agnostic Serialization:** Strongly-typed `serialize()` and `deserialize()` utilities with recursive `Serialized<T>` type inference for `Map` state and collections (compatible with JSON, Protobuf, MessagePack, etc.).
- **TypeScript JSX Runtime (`stillflow.engine/jsx-runtime`):** Full IDE type inference and autocomplete with `"jsx": "preserve"` and `"moduleResolution": "bundler"`.
- **Test Suite & CI/CD:** Unit and DOM integration tests powered by Vitest and happy-dom, automated GitHub Actions CI, and OIDC Trusted Publishing to npm.
