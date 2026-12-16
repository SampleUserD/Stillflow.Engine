import { template, types } from '@babel/core'
import { Target } from "@/stillflow-new-compiler/vm-abstracts"

import { HIRNode, NodeIdGenerator, SemanticScope } from "@/stillflow-new-compiler/00-00-shared"
import { convert } from "@/stillflow-new-compiler/01-00-conversion"
import { process_semantics } from "@/stillflow-new-compiler/02-00-semantics"
import { analyze } from "@/stillflow-new-compiler/02-01-analysis"
import { desugar } from "@/stillflow-new-compiler/03-00-desugaring"
import { lower_to_program } from "@/stillflow-new-compiler/04-00-lowering"
import { generate_dom_code } from "@/stillflow-new-compiler/05-00-codegen"
import { inline_components } from '@/stillflow-new-compiler/03-01-inlining'
import { hoist_pure_closures } from '@/stillflow-new-compiler/03-02-hoisting'

export const new_target_dom: Target = {
  main(node, environment) {
    const ids = new NodeIdGenerator()

    const entry_name = 'root'

    const { node: converted, context: base } = convert(node, ids, {
      helpers: environment.helpers,
      lexical_scope: environment.scope
    })

    const semanticed = process_semantics(base, converted as HIRNode, SemanticScope.root().enter_component(entry_name, []))

    semanticed.components.set(entry_name, converted as HIRNode)

    for (const [name, comp_hir] of base.components) {
      semanticed.components.set(name, comp_hir)

      const comp_def = base.component_defs.get(name) ?? environment.components.get(name)
      const params = comp_def?.parameters || { ids: [], defaults: {} }

      semanticed.visit_single(comp_hir, {
        ...semanticed,
        active_lexical_scope: base.component_scopes.get(name) ?? semanticed.active_lexical_scope,
        scope: SemanticScope.root().enter_component(name, params.ids),
      })
    }

    const analyzed = analyze(semanticed, entry_name)

    const desugared = desugar(analyzed, converted as HIRNode)

    const desugar_single = (node: HIRNode) => desugar(analyzed, node).node

    const inlined_root = inline_components(desugared.node, desugared.context, { desugar_single, compile: environment.compile })
    const hoisted_root = hoist_pure_closures(inlined_root, desugared.context)
    const lowered = lower_to_program(hoisted_root, { ...desugared.context, desugar_single })
    const generated = generate_dom_code(lowered)

    const module_code = template.statements.ast(generated.templates_init)
    const body_code = template.statements.ast(generated.body)

    const used_helpers = new Set(generated.used_helpers)

    environment.imports.forEach(helper => used_helpers.delete(helper))

    used_helpers.forEach(helper => environment.imports.add(helper))

    if (used_helpers.size > 0) {
      return {
        module: [
          types.importDeclaration(
            Array.from(used_helpers).map(helper => types.importSpecifier(types.identifier(helper), types.identifier(helper))),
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