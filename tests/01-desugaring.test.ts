import { describe, it, expect } from 'vitest';
import { generate } from '@babel/core'
import { parseSync } from '@babel/core';
import type * as t from '@babel/types';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';

/** Хелпер: парсит TSX-выражение в AST и прогоняет conversion -> desugaring */
function run_desugaring(jsx_code: string) {
  const file = parseSync(`const __v = (${jsx_code});`, {
    filename: 'test.tsx',
    presets: ['@babel/preset-typescript'],
    plugins: ['@babel/plugin-syntax-jsx'],
  });

  if (!file) {
    throw new Error('Failed to parse JSX');
  }

  const decl = file.program.body[0] as t.VariableDeclaration;
  const init = decl.declarations[0].init as t.ParenthesizedExpression;
  const raw_node = convert_babel_to_stillflow(init, node => generate(node).code);

  return desugar_tree(wrap_stillflow_node(raw_node));
}

describe('Phase 2: Desugaring', () => {
  it('1. Отделяет события sf:* в events, а на компонентах сохраняет коллбэк-пропсы on*', () => {
    const res = run_desugaring(`
      <div>
        <button sf:click={[handleClick, item.id]} class="btn">Click</button>
        <RowItem onSelect={selectRow} title="static" />
      </div>
    `);

    const button = res.children[0];
    expect(button.desugar_meta.events).toEqual([
      { name: 'click', handler: '[handleClick, item.id]', delegated: true, refs: ["handleClick", "item.id"] },
    ]);
    expect(button.desugar_meta.clean_attributes).toContainEqual({
      type: 'static',
      name: 'class',
      value: 'btn',
    });

    const row_item = res.children[1];
    expect(row_item.verdicts.kind).toBe('Component');
    expect(row_item.desugar_meta.clean_attributes[0]).toEqual({
      type: 'expression',
      name: 'onSelect',
      code: 'selectRow',
      refs: ["selectRow"]
    });
  });

  it('2. Сворачивает цепочку <if> / <else-if> / <else> в единый узел с branches', () => {
    const res = run_desugaring(`
      <section>
        <if condition={step === 1}>
          <span>First</span>
        </if>
        <elif condition={step === 2}>
          <span>Second</span>
        </elif>
        <else>
          <em>Fallback</em>
        </else>
      </section>
    `);

    // Все 3 соседних тега должны свернуться в 1 узел 'if' внутри <section>
    expect(res.children.length).toBe(1);

    const if_node = res.children[0];
    expect(if_node.verdicts.kind).toBe('if');
    expect(if_node.desugar_meta.branches?.length).toBe(3);

    const branches = if_node.desugar_meta.branches!;
    expect(branches[0].condition).toBe('step === 1');
    expect(branches[1].condition).toBe('step === 2');
    expect(branches[2].condition).toBeNull();
  });

  it('3. Извлекает локальные объявления <let> и спецификацию <for select={...}>', () => {
    const res = run_desugaring(`
      <ul>
        <let total={items.length} />
        <for select={items}>
          <li>{$it.name}</li>
        </for>
      </ul>
    `);

    expect(res.desugar_meta.declarations).toEqual([
      { name: 'total', initializer: 'items.length', refs: ["items.length"] },
    ]);

    const for_node = res.children.find((c) => c.verdicts.kind === 'for');
    expect(for_node).toBeDefined();
    expect(for_node!.desugar_meta.for_specs?.select_code).toBe('items');
  });
});
