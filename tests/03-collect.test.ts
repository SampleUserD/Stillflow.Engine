import { describe, it, expect } from 'vitest';
import { parseSync, generate } from '@babel/core';
import type * as t from '@babel/types';
import type { Component } from '@/stillflow-compiler/abstracts/vm.target';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import { normalize_tree } from '@/stillflow-compiler/phases/normalize';
import { collect } from '@/stillflow-compiler/phases/new.collect';

function compile_to_annotated(jsx_code: string) {
  const file = parseSync(`const __v = (${jsx_code});`, {
    filename: 'test.tsx',
    presets: ['@babel/preset-typescript'],
    plugins: ['@babel/plugin-syntax-jsx'],
  });
  if (!file) throw new Error('Failed to parse JSX');

  const decl = file.program.body[0] as t.VariableDeclaration;
  const init = decl.declarations[0].init as t.ParenthesizedExpression;

  return normalize_tree(desugar_tree(wrap_stillflow_node(convert_babel_to_stillflow(init, node => generate(node).code))));
}

function make_component(
  name: string,
  ids: string[],
  defaults: Record<string, string>,
  jsx_body: string
): Component {
  const file = parseSync(`const __v = (${jsx_body});`, {
    filename: 'comp.tsx',
    presets: ['@babel/preset-typescript'],
    plugins: ['@babel/plugin-syntax-jsx'],
  });
  const decl = file!.program.body[0] as t.VariableDeclaration;
  const init = decl.declarations[0].init as t.ParenthesizedExpression;

  return {
    name,
    parameters: { ids, defaults },
    body: init,
  } as unknown as Component;
}

describe('Phase 4: Collect (ScopeFrame, Collector & Macro Inlining)', () => {
  it('1. Разворачивает компонент с подстановкой пропсов и значений по умолчанию', () => {
    const badge = make_component(
      'Badge',
      ['label', 'count'],
      { count: '10' },
      `<span class="badge">{label}: {count}</span>`
    );

    const components = new Map<string, Component>([['Badge', badge]]);
    const root_annotated = compile_to_annotated(`
      <div>
        <Badge label={userName} />
      </div>
    `);

    const { root, summary } = collect(root_annotated, {
      components,
      compile_element: (el) => normalize_tree(desugar_tree(wrap_stillflow_node(convert_babel_to_stillflow(el as t.Expression, node => generate(node).code)))),
    });

    // <Badge> должен инлайниться в <span>
    const inlined_span = root.children[0];
    expect(inlined_span.annotated.verdicts.kind).toBe('Element');
    expect((inlined_span.annotated.node as any).tag).toBe('span');

    // Проверяем подстановку `(userName)` и дефолта `(10)` в таблице выражений
    const codes = summary.expressions.map((e) => e.code);
    expect(codes).toContain('(userName)');
    expect(codes).toContain('(10)');
  });

  it('2. Останавливает бесконечную рекурсию компонента и ставит has_recursive_component', () => {
    const tree_node = make_component(
      'TreeNode',
      ['node'],
      {},
      `<li>{node.title}<ul><TreeNode node={node.child} /></ul></li>`
    );

    const components = new Map<string, Component>([['TreeNode', tree_node]]);
    const root_annotated = compile_to_annotated(`<TreeNode node={rootData} />`);

    const { root } = collect(root_annotated, {
      components,
      compile_element: (el) => normalize_tree(desugar_tree(wrap_stillflow_node(convert_babel_to_stillflow(el as t.Expression, node => generate(node).code)))),
    });

    // Первый уровень развернулся в <li>
    expect(root.annotated.verdicts.kind).toBe('Element');
    const ul = root.children[1];
    // Внутренний вызов <TreeNode> остановлен и помечен как рекурсивный
    const recursive_call = ul.children[0];
    expect(recursive_call.verdicts.has_recursive_component).toBe(true);
  });

  it('3. Собирает for_items_masks по полям $it и вычисляет has_subtree_dynamics', () => {
    const root_annotated = compile_to_annotated(`
      <table>
        <thead>
          <tr><th>ID</th><th>Label</th></tr>
        </thead>
        <tbody>
          <for select={rows}>
            <tr class={selected === $it.id ? 'danger' : ''}>
              <td>{$it.id}</td>
              <td>{$it.label}</td>
            </tr>
          </for>
        </tbody>
      </table>
    `);

    const { root, summary } = collect(root_annotated, {
      components: new Map(),
      compile_element: (el) => normalize_tree(desugar_tree(wrap_stillflow_node(convert_babel_to_stillflow(el as t.Expression, node => generate(node).code)))),
    });

    // Статичный <thead> должен получить has_subtree_dynamics === false
    const thead = root.children[0];
    expect(thead.verdicts.has_subtree_dynamics).toBe(false);

    // <tbody> с <for> должен получить has_subtree_dynamics === true
    const tbody = root.children[1];
    expect(tbody.verdicts.has_subtree_dynamics).toBe(true);

    // В for_items_masks для цикла #1 должны быть отдельные маски для 'id' и 'label'
    const masks = summary.for_items_masks.get(1);
    expect(masks).toBeDefined();
    expect(masks!.id).toBeGreaterThan(0);
    expect(masks!.label).toBeGreaterThan(0);
    expect(masks!.id).not.toBe(masks!.label);
  });
});
