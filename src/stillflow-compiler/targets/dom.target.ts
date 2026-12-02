import { convert_babel_to_stillflow } from "@/stillflow-compiler/phases/transform"
import { desugar_tree, wrap_stillflow_node } from "@/stillflow-compiler/phases/desugaring"
import { normalize_tree } from "@/stillflow-compiler/phases/normalize"
import { lower_to_program } from "@/stillflow-compiler/phases/new.lowering"

import { Target } from "@/stillflow-compiler/abstracts"
import { types, template, generate } from "@babel/core"
import { generate_dom_code } from "@/stillflow-compiler/codegen/dom.index"
import { collect } from "@/stillflow-compiler/phases/new.collect"

export const target_dom: Target = {
  main(node, components) {
    const transformed = convert_babel_to_stillflow(node, node => generate(node).code)
    const desugared = desugar_tree(wrap_stillflow_node(transformed))
    const normalized = normalize_tree(desugared)
    const collected = collect(normalized, {
      components,
      compile_element(element: types.Node) {
        return normalize_tree(
          desugar_tree(
            wrap_stillflow_node(
              convert_babel_to_stillflow(element, node => generate(node).code)
            )
          )
        )
      },
    })
    const lowered = lower_to_program(collected.root, collected.summary)
    const generated = generate_dom_code(lowered)

    const module_code = template.statements.ast(generated.templates_init)
    const body_code = template.statements.ast(generated.body)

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