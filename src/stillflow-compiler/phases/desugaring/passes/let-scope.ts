import { AnnotatedNode, DesugarContext, DesugarStep } from "@/stillflow-compiler/phases/desugaring/nodes"
import { LocalDeclaration } from "@/stillflow-compiler/phases/desugaring/nodes/node.annotation"

import { fold } from "@/stillflow-compiler/combinators"

const is_let_element = (wrapper: AnnotatedNode): boolean => {
  return wrapper.node.kind === 'Element' && wrapper.node.tag === 'let'
}

const partition_let_children = fold<AnnotatedNode, { vars: LocalDeclaration[], rest: AnnotatedNode[] }, DesugarContext>(
  () => ({ vars: [], rest: [] }),
  (accumulator, child) => {
    if (!is_let_element(child)) {
      return {
        ...accumulator,
        rest: [
          ...accumulator.rest,
          child
        ]
      }
    }

    const new_variables: LocalDeclaration[] = []

    for (const attribute of child.desugar_meta.clean_attributes) {
      if (attribute.type === 'expression') {
        new_variables.push({
          name: attribute.name,
          refs: attribute.refs,
          initializer: attribute.code
        })
      }
    }

    return {
      ...accumulator,
      vars: [...accumulator.vars, ...new_variables]
    }
  }
)

export const extract_let_scope_pass: DesugarStep = (wrapper, context) => {
  const { vars, rest } = partition_let_children(wrapper.children, context)

  if (vars.length === 0) {
    return wrapper
  }

  return {
    ...wrapper,
    children: rest,
    desugar_meta: {
      ...wrapper.desugar_meta,
      declarations: [
        ...wrapper.desugar_meta.declarations,
        ...vars
      ]
    }
  }
}

