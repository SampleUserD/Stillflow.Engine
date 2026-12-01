import { convert_babel_to_stillflow } from "@/stillflow-compiler/phases/transform"
import { desugar_tree, wrap_stillflow_node } from "@/stillflow-compiler/phases/desugaring"
import { normalize_tree } from "@/stillflow-compiler/phases/normalize"
import { collect_tree } from "@/stillflow-compiler/phases/collect"
import { lower_to_program } from "@/stillflow-compiler/phases/lowering"

import { Target } from "@/stillflow-compiler/abstracts"
import { types, template, generate } from "@babel/core"
import { emit_dom_from_program } from "@/stillflow-compiler/codegen/dom"

export const target_dom: Target = {
  main(node, components, uid) {
    const transformed = convert_babel_to_stillflow(node, node => generate(node).code)
    const desugared = desugar_tree(wrap_stillflow_node(transformed))
    const normalized = normalize_tree(desugared)
    const collected = collect_tree(normalized, components, (jsx: types.JSXElement) => {
      const transformed = convert_babel_to_stillflow(jsx, node => generate(node).code)
      const desugared = desugar_tree(wrap_stillflow_node(transformed))
      const normalized = normalize_tree(desugared)

      return normalized
    })
    const lowered = lower_to_program(collected.tree, collected.summary)
    const generated = emit_dom_from_program(lowered, uid)

    const module_code = template.statements.ast(generated.module_code)
    const body_code = template.statements.ast(generated.body_code)

    if (generated.used_helpers.size > 0) {
      return {
        module: [
          types.importDeclaration(
            Array.from(generated.used_helpers).map(helper => types.importSpecifier(types.identifier(helper), types.identifier(helper))),
            types.stringLiteral('@stillflow/engine')
          ),
          ...module_code
        ],
        body: body_code
      }
    } else {
      return {
        module: module_code,
        body: body_code
      }
    }
  }
}