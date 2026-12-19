import { describe, expect, it } from "vitest"
import { parseSync } from "@babel/core"
import generate from "@babel/generator"
import { JSDOM } from "jsdom"

import { collect_file_components } from "../../src/stillflow-plugins/plugin.module.collect-components"
import { new_target_dom } from "../../src/stillflow-new-compiler/dom.target"

function compileAndMount(source: string, extraSetup?: (collected: ReturnType<typeof collect_file_components>) => void) {
  const ast = parseSync(source, {
    filename: "test.tsx",
    parserOpts: { plugins: ["typescript", "jsx"] },
  })!

  const collected = collect_file_components(ast, "test.tsx")
  if (extraSetup) extraSetup(collected)

  let jsxRoot: any = null
  for (const stmt of ast.program.body) {
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations) {
        if (
          decl.init?.type === "CallExpression" &&
          decl.init.callee.type === "CallExpression" &&
          decl.init.callee.callee.type === "Identifier" &&
          decl.init.callee.callee.name === "$"
        ) {
          jsxRoot = decl.init.callee.arguments[0]
        }
      }
    }
  }

  const compiled = new_target_dom.main(jsxRoot, {
    scope: collected.root_scope,
    helpers: collected.local_helpers,
    components: collected.locals,
    imports: new Set(),
    compile: () => { },
    uid: 0,
    append_module() { },
    targets: {},
    is_root: true,
    patched_roots: new Set(),
    filename: String()
  })

  const moduleCode = compiled.module.map((s) => generate(s).code).join("\n")
  const bodyCode = compiled.body.map((s) => generate(s).code).join("\n")

  const dom = new JSDOM(`<!DOCTYPE html><body></body>`, { runScripts: "outside-only" })
  const { window } = dom

  const cleanModuleCode = moduleCode
    .replace(/^import\s+.*?;?\s*$/gm, "")
  const executable = `
    function __mount_for() {}
    function __delegate_list() {}
    function __delegate(el, ev, fn) { el.addEventListener(ev, fn); }
    ${cleanModuleCode}
    (function($parent, $before = null) {
       ${bodyCode}
    })(document.body);
  `

  window.eval(executable)
  return window
}

describe("Lexical scoping edge cases (shadowing, recursion, cross-file, collisions)", () => {
  it("1. respects lexical shadowing across module, component, and <let> scopes", () => {
    const win = compileAndMount(`
      const format = (v: string) => "module:" + v

      function Card() {
        function format(v: string): string {
          return "card:" + v
        }

        function Inner() {
          return (
            <div>
              <span class="from-card">{format("A")}</span>
              <let format={(v: string) => "let:" + v}>
                <span class="from-let">{format("B")}</span>
              </let>
            </div>
          )
        }

        return (
          <section>
            <span class="top">{format("C")}</span>
            <Inner />
          </section>
        )
      }

      const App = $(<Card />)(document.body)
    `)

    expect(win.document.querySelector(".top")?.textContent).toBe("card:C")
    expect(win.document.querySelector(".from-card")?.textContent).toBe("card:A")
    expect(win.document.querySelector(".from-let")?.textContent).toBe("let:B")
  })

  it("2. expands multi-level nested helpers inside BlockStatements (if/else branches)", () => {
    const win = compileAndMount(`
      function Panel(value: number) {
        function classify(n: number): string {
          function positiveTag(x: number): string {
            return "POS:" + x
          }
          function negativeTag(x: number): string {
            return "NEG:" + Math.abs(x)
          }

          if (n >= 0) {
            return positiveTag(n)
          } else {
            return negativeTag(n)
          }
        }

        return (
          <div>
            <p class="p1">{classify(value)}</p>
            <p class="p2">{classify(-7)}</p>
          </div>
        )
      }

      const App = $(<Panel value={42} />)(document.body)
    `)

    expect(win.document.querySelector(".p1")?.textContent).toBe("POS:42")
    expect(win.document.querySelector(".p2")?.textContent).toBe("NEG:7")
  })

  it("3. preserves private and renamed exported helpers across separate modules", () => {
    const remoteAst = parseSync(
      `
      function privateDecorate(s: string): string {
        return "<<" + s + ">>"
      }

      function internalHelper(s: string): string {
        return privateDecorate(s.trim())
      }

      export { internalHelper as publicHelper }

      export function RemoteBadge(label: string) {
        return <span class="remote">{privateDecorate(label)}</span>
      }
      `,
      { filename: "remote.tsx", parserOpts: { plugins: ["typescript", "jsx"] } }
    )!

    const remoteCollected = collect_file_components(remoteAst, "remote.tsx")

    const win = compileAndMount(
      `
      function LocalWrapper() {
        return (
          <div>
            <RemoteBadge label="ok" />
            <span class="via-helper">{publicHelper("  hi  ")}</span>
          </div>
        )
      }

      const App = $(<LocalWrapper />)(document.body)
      `,
      (mainCollected) => {
        const badge = remoteCollected.exports.get("RemoteBadge")!
        const helper = remoteCollected.export_helpers.get("publicHelper")!
        mainCollected.locals.set("RemoteBadge", badge)
        mainCollected.local_helpers.set("publicHelper", helper)
      }
    )

    expect(win.document.querySelector(".remote")?.textContent).toBe("<<ok>>")
    expect(win.document.querySelector(".via-helper")?.textContent).toBe("<<hi>>")
  })

  it("4. isolates multi-level identically named nested components across distinct parents", () => {
    const win = compileAndMount(`
      function ParentA() {
        function Item() {
          function Icon() {
            return <i class="ico-a">A</i>
          }
          return <div class="item-a"><Icon /></div>
        }
        return <section class="pa"><Item /></section>
      }

      function ParentB() {
        function Item() {
          function Icon() {
            return <i class="ico-b">B</i>
          }
          return <div class="item-b"><Icon /></div>
        }
        return <section class="pb"><Item /></section>
      }

      const App = $(<div><ParentA /><ParentB /></div>)(document.body)
    `)

    expect(win.document.querySelector(".pa .item-a .ico-a")?.textContent).toBe("A")
    expect(win.document.querySelector(".pb .item-b .ico-b")?.textContent).toBe("B")
  })
})
