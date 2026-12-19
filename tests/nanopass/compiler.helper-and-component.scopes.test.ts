import { describe, expect, it } from "vitest"
import { parseSync } from "@babel/core"
import generate from "@babel/generator"
import { JSDOM } from "jsdom"

import { collect_file_components } from "../../src/stillflow-plugins/plugin.module.collect-components"
import { new_target_dom } from "../../src/stillflow-new-compiler/dom.target"

function compileAndMount(source: string) {
  const ast = parseSync(source, {
    filename: "test.tsx",
    parserOpts: { plugins: ["typescript", "jsx"] },
  })!

  const collected = collect_file_components(ast, "test.tsx")

  // Находим корень $(...)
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
    components: collected.locals,
    helpers: collected.local_helpers,
    scope: collected.root_scope,
    imports: new Set(),
    compile() { },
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

  // Исполняем сгенерированный шаблон и монтируем в document.body
  const executable = `
    ${moduleCode}
    (function($parent, $before = null) {
      ${bodyCode}
    })(document.body);
  `
  window.eval(executable)
  return window.document.body
}

describe("Lexical scoping for nested components & helpers", () => {
  it("resolves deeply nested components, TS-typed helpers, and recursive functions", () => {
    const body = compileAndMount(`
      function Card(title: string, subheader: any) {
        function SubCard(title: string) {
          function Header(title: string) {
            return <h3>{helper(title)}</h3>
          }
          return <div><Header title={title} /></div>
        }

        function helper(text: string): string {
          return \`Hello, \${text}\`
        }

        function fib(n: number): number {
          if (n === 0 || n === 1) return n
          return fib(n - 1) + fib(n - 2)
        }

        return (
          <div class="card">
            <h1><SubCard title="Viewers!" /></h1>
            <h2>{fib(title.length)}</h2>
            <div class="card-subheader">{subheader}</div>
          </div>
        )
      }

      const App = $(<Card title="Hello, viewers!" subheader={<h2>Hello!</h2>} />)(document.body)
    `)

    expect(body.querySelector("h3")?.textContent).toBe("Hello, Viewers!")
    expect(body.querySelector("h2")?.textContent).toBe("610") // fib(15)
    expect(body.querySelector(".card-subheader h2")?.textContent).toBe("Hello!")
  })

  it("isolates identically named nested components across different parent components", () => {
    const body = compileAndMount(`
      function CardA() {
        function Badge() {
          return <span class="badge-a">Alpha</span>
        }
        return <div class="a"><Badge /></div>
      }

      function CardB() {
        function Badge() {
          return <span class="badge-b">Beta</span>
        }
        return <div class="b"><Badge /></div>
      }

      const App = $(<div><CardA /><CardB /></div>)(document.body)
    `)

    expect(body.querySelector(".a .badge-a")?.textContent).toBe("Alpha")
    expect(body.querySelector(".b .badge-b")?.textContent).toBe("Beta")
  })
})
