import { describe, expect, it } from "vitest"
import { parseSync, types } from "@babel/core"
import generate from "@babel/generator"
import { unwrap } from "../../src/stillflow-new-compiler/00-00-shared/unwrap"

function unwrapCode(tsExpr: string): string {
  const file = parseSync(`const __expr = (${tsExpr});`, {
    parserOpts: { plugins: ["typescript"] },
  })
  const decl = file!.program.body[0] as types.VariableDeclaration
  const cleaned = unwrap(decl.declarations[0].init!)
  return generate(cleaned, { compact: true }).code
}

describe("unwrap (TS type stripping)", () => {
  it("strips top-level as, satisfies, non-null, and type assertions", () => {
    expect(unwrapCode(`(val as string)!`)).toBe(`val`)
    expect(unwrapCode(`({ a: 1 } satisfies Record<string, number>)`)).toBe(`{a:1}`)
    expect(unwrapCode(`<number>count`)).toBe(`count`)
  })

  it("strips parameter types, return types, and generics from arrow handlers", () => {
    const out = unwrapCode(
      `<T,>(e: MouseEvent, item: Item): void => handle(e.target as HTMLButtonElement, item!)`
    )
    expect(out).toBe(`(e,item)=>handle(e.target,item)`)
  })

  it("strips local type/interface declarations, typed variables, and call generics inside handler body", () => {
    const out = unwrapCode(`(e: Event) => {
      type Payload = { id: number };
      interface Meta { tag: string }
      declare const external: number;
      const { id }: Payload = fetchData<Payload>(e);
      const map = new Map<string, number>();
      return id;
    }`)

    expect(out).not.toContain("Payload")
    expect(out).not.toContain("Meta")
    expect(out).not.toContain("external")
    expect(out).not.toContain("<")
    expect(out).toContain("const{id}=fetchData(e);")
    expect(out).toContain("const map=new Map();")
  })

  it("strips TS annotations inside tuple event handlers [fn, arg]", () => {
    const out = unwrapCode(`[(e: MouseEvent, it: Item) => select(it.id!), $it as Item] as const`)
    expect(out).toBe(`[(e,it)=>select(it.id),$it]`)
  })
})
