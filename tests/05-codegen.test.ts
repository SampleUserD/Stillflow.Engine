import { describe, it, expect } from 'vitest';
import { parseSync, generate } from '@babel/core';
import type * as t from '@babel/types';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import { normalize_tree } from '@/stillflow-compiler/phases/normalize';
import { collect } from '@/stillflow-compiler/phases/new.collect';
import { lower_to_program } from '@/stillflow-compiler/phases/new.lowering';
import { generate_dom_code } from '@/stillflow-compiler/codegen/dom.index';

function run_codegen(jsx_code: string) {
  const file = parseSync(`const __v = (${jsx_code});`, {
    filename: 'test.tsx',
    presets: ['@babel/preset-typescript'],
    plugins: ['@babel/plugin-syntax-jsx'],
  });
  if (!file) throw new Error('Failed to parse JSX');

  const decl = file.program.body[0] as t.VariableDeclaration;
  const init = decl.declarations[0].init as t.ParenthesizedExpression;
  const annotated = normalize_tree(desugar_tree(wrap_stillflow_node(convert_babel_to_stillflow(init, node => generate(node).code))));

  const { root, summary } = collect(annotated, {
    components: new Map(),
    compile_element: (el) => normalize_tree(desugar_tree(wrap_stillflow_node(convert_babel_to_stillflow(el as t.Expression, node => generate(node).code)))),
  });

  const mod = lower_to_program(root, summary);
  return generate_dom_code(mod);
}

describe('Phase 6: Codegen (Behavior Tree: SoA vs AoS & Event Lifting)', () => {
  it('1. Выбирает SoA-стратегию с Event Lifting и прямым className для плоского <for>', () => {
    const out = run_codegen(`
      <ul>
        <for select={items}>
          <li class={$it.active ? 'active' : ''}>
            <button sf:click={[onPick, $it.id]}>{$it.title}</button>
          </li>
        </for>
      </ul>
    `);

    // SoA-драйвер и поднятие события на контейнер списка
    expect(out.body).toContain('__soa: true');
    expect(out.body).toContain('__delegate_list');
    expect(out.used_helpers.has('__delegate_list')).toBe(true);
    expect(out.used_helpers.has('__delegate')).toBe(false);

    // Прямое DOM-свойство className без лишних __prev_ в SoA
    expect(out.body).toContain('.className =');
    expect(out.body).not.toContain('__prev_');
  });

  it('2. Откатывается на AoS-стратегию с __prev_ кэшем, если внутри <for> есть вложенный <if>', () => {
    const out = run_codegen(`
      <ul>
        <for select={items}>
          <li>
            <span>{$it.title}</span>
            <if condition={$it.hasBadge}>
              <b>NEW</b>
            </if>
          </li>
        </for>
      </ul>
    `);

    // Наличие вложенной ветки <if> должно переключить подпрограмму с SoA на AoS
    expect(out.body).not.toContain('__soa: true');
    expect(out.body).toContain('return {');
    expect(out.body).toContain('root:');
    expect(out.body).toContain('patch');
    expect(out.body).toContain('__prev_');
  });

  it('3. Откатывается на AoS-стратегию при наличии локальной переменной <let> внутри <for>', () => {
    const out = run_codegen(`
      <ul>
        <for select={items}>
          <li>
            <let upper={$it.title.toUpperCase()} />
            <span>{upper}</span>
          </li>
        </for>
      </ul>
    `);

    expect(out.body).not.toContain('__soa: true');
    expect(out.body).toContain('let upper =');
  });
});
