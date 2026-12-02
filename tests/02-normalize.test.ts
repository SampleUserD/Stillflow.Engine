import { describe, it, expect } from 'vitest';
import { parseSync, generate } from '@babel/core';
import type * as t from '@babel/types';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import { normalize_tree } from '@/stillflow-compiler/phases/normalize';

function run_normalize(jsx_code: string) {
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

describe('Phase 3: Normalize (Template Blueprint Verdicts)', () => {
  it('1. Разрешает can_clone_template для дерева с динамическим текстом, атрибутами и событиями', () => {
    const res = run_normalize(`
      <tr class={isSelected ? 'danger' : ''}>
        <td>{row.id}</td>
        <td><a sf:click={[onSelect, row.id]}>{row.label}</a></td>
      </tr>
    `);

    expect(res.verdicts.can_clone_template).toBe(true);
    expect(res.children[0].verdicts.can_clone_template).toBe(true);
    expect(res.children[1].verdicts.can_clone_template).toBe(true);
  });

  it('2. Запрещает can_clone_template на контейнере, содержащем <for> или <if>', () => {
    const res = run_normalize(`
      <table>
        <tbody>
          <for select={rows}>
            <tr><td>{$it.id}</td></tr>
          </for>
        </tbody>
      </table>
    `);

    // <table> и <tbody> не могут клонироваться как статический шаблон
    expect(res.verdicts.can_clone_template).toBe(false);
    const tbody = res.children[0];
    expect(tbody.verdicts.can_clone_template).toBe(false);

    // Но строка <tr> внутри <for> — может!
    const for_node = tbody.children[0];
    const row_tr = for_node.children[0];
    expect(row_tr.verdicts.can_clone_template).toBe(true);
  });

  it('3. Запрещает can_clone_template на контейнере с <if>, но разрешает внутри самой ветки', () => {
    const res = run_normalize(`
      <div>
        <if condition={true}>
          <span>Text</span>
        </if>
      </div>
    `);

    // Контейнер <div> и сам узел <if> не могут клонироваться как шаблон
    expect(res.verdicts.can_clone_template).toBe(false);
    const if_node = res.children[0];
    expect(if_node.verdicts.can_clone_template).toBe(false);

    // А вложенный статический <span> внутри ветки — может!
    const branch_span = if_node.desugar_meta.branches![0].children[0];
    expect(branch_span.verdicts.can_clone_template).toBe(true);
  });
});
