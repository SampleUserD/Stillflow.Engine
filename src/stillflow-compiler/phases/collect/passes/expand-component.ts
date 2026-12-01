import type { AnnotatedNode } from '@/stillflow-compiler/phases/desugaring';
import type { Component } from '@/stillflow-compiler/abstracts/vm.target';

/** Безопасная лексическая замена имён пропсов (props.x и x) в JS-выражении */
function replace_identifiers(code: string, subs: Readonly<Record<string, string>>): string {
  const keys = Object.keys(subs);
  if (keys.length === 0) return code;

  // Сначала длинные цепочки (props.item), затем короткие (item)
  keys.sort((a, b) => b.length - a.length);
  let out = code;
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![.\\w$])${escaped}(?![\\w$])`, 'g');
    out = out.replace(re, `(${subs[key]})`);
  }
  return out;
}

/** Строит таблицу подстановок из переданных атрибутов вызова + defaults компонента */
export function build_prop_substitutions(
  call_node: AnnotatedNode,
  def: Component
): Record<string, string> {
  const passed: Record<string, string> = {};

  for (const attr of call_node.desugar_meta.clean_attributes) {
    if (attr.type === 'static') passed[attr.name] = JSON.stringify(attr.value);
    else if (attr.type === 'boolean') passed[attr.name] = 'true';
    else if (attr.type === 'expression') {
      passed[attr.name] = attr.code;
    }
  }

  const subs: Record<string, string> = {};
  const ids = def.parameters.ids;

  // Поддержка объектного параметра `function Comp(props) { return <for select={props.items}>... }`
  if (ids.length === 1 && !(ids[0] in passed)) {
    const obj_name = ids[0];
    for (const [k, v] of Object.entries(passed)) {
      subs[`${obj_name}.${k}`] = v;
    }
  } else {
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];

      if (id in def.parameters.defaults) subs[id] = def.parameters.defaults[id];

      subs[id] = passed[id];
    }
  }

  return subs;
}

/** Рекурсивно подставляет значения пропсов в уже нормализованный AnnotatedNode тела компонента */
export function substitute_annotated_tree(
  w: AnnotatedNode,
  subs: Readonly<Record<string, string>>
): AnnotatedNode {
  if (Object.keys(subs).length === 0) return w;

  let next_node = w.node;
  if (next_node.kind === 'DynamicText') {
    next_node = {
      ...next_node,
      value: {
        ...next_node.value,
        code: replace_identifiers(next_node.value.code, subs),
      },
    };
  } else if (next_node.kind === 'Expression') {
    next_node = {
      ...next_node,
      code: replace_identifiers(next_node.code, subs),
    };
  }

  const next_attrs = w.desugar_meta.clean_attributes.map((attr) =>
    attr.type === 'expression' || attr.type === 'spread'
      ? { ...attr, code: replace_identifiers(attr.code, subs) }
      : attr
  );

  const next_events = w.desugar_meta.events.map((ev) => ({
    ...ev,
    handler: replace_identifiers(ev.handler, subs),
  }));

  const next_locals = w.desugar_meta.declarations.map((loc) => ({
    ...loc,
    init_code: replace_identifiers(loc.initializer, subs),
  }));

  const next_for = w.desugar_meta.for_specs
    ? {
      ...w.desugar_meta.for_specs,
      select_code: replace_identifiers(w.desugar_meta.for_specs.select_code, subs),
    }
    : undefined;

  const next_branches = w.desugar_meta.branches?.map((br) => ({
    ...br,
    condition: br.condition !== null ? replace_identifiers(br.condition, subs) : null,
    children: br.children.map((c) => substitute_annotated_tree(c, subs)),
  }));

  return {
    ...w,
    node: next_node,
    desugar_meta: {
      ...w.desugar_meta,
      clean_attributes: next_attrs,
      events: next_events,
      declarations: next_locals,
      for_specs: next_for,
      branches: next_branches,
    },
    children: w.children.map((c) => substitute_annotated_tree(c, subs)),
  };
}
