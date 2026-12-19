import { describe, expect, it } from "vitest"
import { parseSync } from "@babel/core"
import generate from "@babel/generator"
import { JSDOM } from "jsdom"

import { collect_file_components } from "../../src/stillflow-plugins/plugin.module.collect-components"
import { new_target_dom } from "../../src/stillflow-new-compiler/dom.target"
import { __mount_if, __patch_if, __mount_if_exclusive, __patch_if_exclusive, __unmount_if } from "../../src/stillflow-runtime/blocks/sync-if"

function compileSnippet(source: string) {
  const ast = parseSync(source, {
    filename: "mount-test.tsx",
    parserOpts: { plugins: ["typescript", "jsx"] },
  })!

  const collected = collect_file_components(ast, "mount-test.tsx")

  const factories: Array<{ name: string; code: string }> = []
  const moduleChunks: string[] = []

  for (const stmt of ast.program.body) {
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations) {
        if (
          decl.id.type === "Identifier" &&
          decl.init?.type === "CallExpression" &&
          decl.init.callee.type === "Identifier" &&
          decl.init.callee.name === "$"
        ) {
          const jsxNode = decl.init.arguments[0] as any
          const compiled = new_target_dom.main(jsxNode, {
            scope: collected.root_scope,
            helpers: collected.local_helpers,
            components: collected.locals,
            imports: new Set(),
            compile: () => { },
            uid: factories.length + 1,
            targets: {},
            is_root: true,
            append_module() { },
            patched_roots: new Set(),
            filename: String()
          })

          const cleanMod = compiled.module
            .map((s) => generate(s).code)
            .join("\n")
            .replace(/^import\s+.*?;?\s*$/gm, "")

          moduleChunks.push(cleanMod)
          const bodyCode = compiled.body.map((s) => generate(s).code).join("\n")

          factories.push({
            name: decl.id.name,
            code: `var ${decl.id.name} = ($parent, $before = null) => {\n${bodyCode}\n};`,
          })
        }
      }
    }
  }

  return { moduleCode: moduleChunks.join("\n"), factoriesCode: factories.map((f) => f.code).join("\n") }
}

function createSandbox(source: string, runnerCode: string) {
  const { moduleCode, factoriesCode } = compileSnippet(source)
  const dom = new JSDOM(`<!DOCTYPE html><body></body>`, { runScripts: "outside-only" })
  const { window } = dom

    // Пробрасываем актуальные рантайм-хелперы <if> из исходников
    ; (window as any).__unmount_if = __unmount_if
    ; (window as any).__mount_if = __mount_if
    ; (window as any).__patch_if = __patch_if
    ; (window as any).__mount_if_exclusive = __mount_if_exclusive
    ; (window as any).__patch_if_exclusive = __patch_if_exclusive

  const executable = `
    ${moduleCode}
    ${factoriesCode}
    ${runnerCode}
  `

  window.eval(executable)
  return window
}

describe("<mount it={plugin} /> & .unmount() lifecycle", () => {
  it("mounts a compiled factory strictly at the anchor position between siblings", () => {
    const win = createSandbox(
      `
      const Widget = $(<span class="widget">Inside</span>)
      const App = $(
        <div class="box">
          <header>Top</header>
          <mount it={Widget} />
          <footer>Bottom</footer>
        </div>
      )
      `,
      `
      const update = App(document.body);
      window.__update = update;
      `
    )

    const children = Array.from(win.document.querySelector(".box")!.children).map((el) => el.textContent)
    expect(children).toEqual(["Top", "Inside", "Bottom"])
  })

  it("hot-swaps mounted plugins reactively and unmounts the previous instance", () => {
    const win = createSandbox(
      `
      const PluginA = $(<p class="p-a">Plugin A</p>)
      const PluginB = $(<p class="p-b">Plugin B</p>)
      const App = $(
        <div class="host">
          <span>Start</span>
          <mount it={window.__activePlugin} />
          <span>End</span>
        </div>
      )
      `,
      `
      window.__activePlugin = PluginA;
      const update = App(document.body);
      window.__update = update;
      window.__setPlugin = (next) => {
        window.__activePlugin = next;
        update(-1);
      };
      `
    )

    const host = win.document.querySelector(".host")!
    expect(Array.from(host.children).map((el) => el.textContent)).toEqual(["Start", "Plugin A", "End"])

      // Переключаем на PluginB
      ; (win as any).__setPlugin((win as any).PluginB)
    expect(win.document.querySelector(".p-a")).toBeNull()
    expect(Array.from(host.children).map((el) => el.textContent)).toEqual(["Start", "Plugin B", "End"])

      // Переключаем на null (размонтируем виджет)
      ; (win as any).__setPlugin(null)
    expect(win.document.querySelector(".p-b")).toBeNull()
    expect(Array.from(host.children).map((el) => el.textContent)).toEqual(["Start", "End"])

      // Возвращаем обратно PluginA
      ; (win as any).__setPlugin((win as any).PluginA)
    expect(Array.from(host.children).map((el) => el.textContent)).toEqual(["Start", "Plugin A", "End"])
  })

  it("unmounts nested <mount> when enclosing <if> branch switches or root unmounts", () => {
    const win = createSandbox(
      `
      const SubWidget = $(<em class="sub">Active Widget</em>)
      const App = $(
        <section class="wrap">
          <if when={window.__visible}>
            <mount it={SubWidget} />
          </if>
          <else>
            <strong class="fallback">Hidden</strong>
          </else>
        </section>
      )
      `,
      `
      window.__visible = true;
      const update = App(document.body);
      window.__toggle = (val) => {
        window.__visible = val;
        update(-1);
      };
      window.__unmountRoot = () => update.unmount();
      `
    )

    expect(win.document.querySelector(".sub")?.textContent).toBe("Active Widget")
    expect(win.document.querySelector(".fallback")).toBeNull()

      // Переключаем <if> на <else> — SubWidget должен чисто размонтироваться
      ; (win as any).__toggle(false)
    expect(win.document.querySelector(".sub")).toBeNull()
    expect(win.document.querySelector(".fallback")?.textContent).toBe("Hidden")

      // Размонтируем весь корень App
      ; (win as any).__unmountRoot()
    expect(win.document.querySelector(".wrap")).toBeNull()
  })
})
