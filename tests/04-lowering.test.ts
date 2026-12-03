import { describe, it, expect } from 'vitest';
import { parseSync, generate } from '@babel/core';
import type * as t from '@babel/types';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import { normalize_tree } from '@/stillflow-compiler/phases/normalize';
import { collect } from '@/stillflow-compiler/phases/new.collect';
import {
  lower_to_program,
  LOWERING_DISPATCH_TABLE,
} from '@/stillflow-compiler/phases/new.lowering';
import { ProgramBuilder } from '@/stillflow-compiler/phases/new.lowering/builder';
import { run_lowering_fsm } from '@/stillflow-compiler/phases/new.lowering/fsm';

function run_lowering(jsx_code: string) {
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

  return lower_to_program(root, summary);
}

describe('Phase 5: Lowering (Tabular FSM & IR Builder)', () => {
  it('1. В состоянии blueprint эмитит CLONE_TEMPLATE и пропускает полностью статические ветки', () => {
    const mod = run_lowering(`
      <div class="card">
        <header>
          <h1>Static Title</h1>
          <p>Static Description</p>
        </header>
        <span class="value">{dynamicValue}</span>
      </div>
    `);

    expect(mod.templates.length).toBe(1);
    const entry = mod.subprograms[mod.entry];

    // Корневой узел клонируется из шаблона
    expect(entry.mount[0].op).toBe('CLONE_TEMPLATE');

    // Статический <header> (индекс 0) должен быть полностью пропущен,
    // а для динамического <span> (индекс 1) и его текста (индекс 0) сгенерирован CHILD_AT
    const child_at_ops = entry.mount.filter((op) => op.op === 'CHILD_AT');
    expect(child_at_ops.length).toBe(2);
    expect((child_at_ops[0] as any).index_path).toEqual([1]);
    expect((child_at_ops[1] as any).src).toBe((child_at_ops[0] as any).dst);
    expect((child_at_ops[1] as any).index_path).toEqual([1]);
  });

  it('2. Склеивает соседние GUARD_DIRTY с одинаковой битовой маской в один блок', () => {
    const mod = run_lowering(`
      <div title={user.name} data-label={user.name}>
        <span>{user.name}</span>
      </div>
    `);

    const entry = mod.subprograms[mod.entry];
    const guards = entry.patch.filter((op) => op.op === 'GUARD_DIRTY');

    // Все 3 привязки зависят от `user.name` — должны слиться в ОДИН GUARD_DIRTY с skip_count = 3
    expect(guards.length).toBe(1);
    expect((guards[0] as any).skip_count).toBe(3);
  });

  it('3. Выбрасывает ошибку при попытке опустить управляющий узел <for> в состоянии blueprint', () => {
    const file = parseSync(`const __v = (<for select={rows}><tr><td>1</td></tr></for>);`, {
      filename: 'test.tsx',
      presets: ['@babel/preset-typescript'],
      plugins: ['@babel/plugin-syntax-jsx'],
    });
    const decl = file!.program.body[0] as t.VariableDeclaration;
    const init = decl.declarations[0].init as t.ParenthesizedExpression;
    const annotated = normalize_tree(desugar_tree(wrap_stillflow_node(convert_babel_to_stillflow(init, node => generate(node).code))));

    const { root, summary } = collect(annotated, {
      components: new Map(),
      compile_element: (el) => normalize_tree(desugar_tree(wrap_stillflow_node(convert_babel_to_stillflow(el as t.Expression, node => generate(node).code)))),
    });

    const prog = new ProgramBuilder(summary);
    const sp = prog.create_subprogram('root', null);

    expect(() =>
      run_lowering_fsm(LOWERING_DISPATCH_TABLE, [root], {
        program: prog,
        subprogram: sp,
      })
    ).not.toThrow();

    // Принудительный вызов обработчика blueprint['for'] должен сработать как защита инварианта
    expect(() =>
      LOWERING_DISPATCH_TABLE.blueprint.for(root, {
        state: 'blueprint',
        parent_register: 0,
        child_index: 0,
        index_path: [],
        flags: { is_exclusive_container: false },
        builder: { program: prog, subprogram: sp },
        step: () => null,
      } as any)
    ).toThrow(/blueprint/i);
  });
});
