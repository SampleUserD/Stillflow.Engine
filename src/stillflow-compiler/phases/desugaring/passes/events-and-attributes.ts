import { fold } from "@/stillflow-compiler/combinators"

import type { Attributes } from "@/stillflow-compiler/phases/transform/nodes"
import type { DesugarContext, DesugarStep } from "@/stillflow-compiler/phases/desugaring/nodes"
import type { EventBinding } from "@/stillflow-compiler/phases/desugaring/nodes/node.annotation"

const DELEGATED_EVENTS = new Set(['click', 'input', 'change', 'keydown', 'keyup']);

const partition_attributes = fold<Attributes, { events: EventBinding[], attributes: Attributes[], has_dynamic: boolean }, DesugarContext>(
  () => ({ events: [], attributes: [], has_dynamic: false }),
  (accumulator, attribute) => {
    const name = attribute.type === 'expression' || attribute.type === 'static' || attribute.type === 'boolean' ? attribute.name : String()

    if (attribute.type === 'expression' && name.startsWith('sf:')) {
      const event_name = name.slice('sf:'.length)

      return {
        ...accumulator,
        has_dynamic: true,
        events: [
          ...accumulator.events,
          {
            name: event_name,
            handler: attribute.code,
            refs: attribute.refs,
            delegated: DELEGATED_EVENTS.has(event_name)
          }
        ]
      }
    }

    if (attribute.type === 'expression' && name.startsWith('on')) {
      const event_name = name.slice('on'.length).toLowerCase()

      return {
        ...accumulator,
        has_dynamic: true,
        events: [
          ...accumulator.events,
          {
            name: event_name,
            handler: attribute.code,
            refs: attribute.refs,
            delegated: DELEGATED_EVENTS.has(event_name)
          }
        ]
      }
    }

    return {
      ...accumulator,
      has_dynamic: accumulator.has_dynamic || attribute.type === 'expression' || attribute.type === 'spread',
      attributes: [...accumulator.attributes, attribute]
    }
  }
)

export const desugar_attributes_and_events_pass: DesugarStep = (wrapper, context) => {
  if (wrapper.node.kind !== 'Element' && wrapper.node.kind !== 'Component') {
    return wrapper
  }

  const { events, attributes, has_dynamic } = partition_attributes(wrapper.desugar_meta.clean_attributes, context)!

  return {
    ...wrapper,
    verdicts: {
      ...wrapper.verdicts,
      has_dynamic_bindings: wrapper.verdicts.has_dynamic_bindings || has_dynamic,
      is_delegated_event: events.some(event => event.delegated)
    },
    desugar_meta: {
      ...wrapper.desugar_meta,
      events,
      clean_attributes: attributes
    }
  }
}