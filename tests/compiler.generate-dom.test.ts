// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { parse } from '@babel/parser';
import { types } from '@babel/core';
import { transform } from '@/stillflow-vite/dom.pass.transform';
import { lower_to_bytecode } from '../src/stillflow-vite/vm-compiler/pass.lowering';
import { generate_dom } from '@/stillflow-vite/dom.pass.codegen';
import { reconcile_if, reconcile_list, delegate_event } from '@/stillflow-runtime/utilities/index';
import { FenwickCollection } from '@/stillflow-collection/fenwick';
import { FlushableCollection } from '@/stillflow-collection/flushable';
import { SymbolScope } from '@/stillflow-vite/vm-compiler';

function compile_and_mount(jsx_code: string, scope_vars: Record<string, any> = {}) {
  const ast = parse(jsx_code, {
    sourceType: 'module',
    plugins: ['jsx', 'typescript'],
  });
  const jsx = (ast.program.body[0] as types.ExpressionStatement).expression as types.JSXElement;

  const transformed = transform(jsx, new Map());
  const builder = lower_to_bytecode(transformed, new SymbolScope(null));
  const generated = generate_dom(builder);

  const root = document.createElement('div');
  const full_code = `
    let $it = undefined, $index = 0;
    ${generated.module.join('\n')}
    return function($parent) {
      ${generated.mount.join('\n')}
      $parent.appendChild(__s0);
      return function __patch() {
        ${generated.patch.join('\n')}
      };
    };
  `;

  const factory = new Function(
    'reconcile_if',
    'reconcile_list',
    'delegate_event',
    ...Object.keys(scope_vars),
    full_code
  );

  const mount_fn = factory(
    reconcile_if,
    reconcile_list,
    delegate_event,
    ...Object.values(scope_vars)
  );

  const update = mount_fn(root);
  return { root, update };
}

describe('Compiler Pass 3: Codegen & Live DOM Execution', () => {
  it('должен монтировать элементы и точечно обновлять текст и свойства при вызове update()', () => {
    const state = { count: 1, active: false };

    const { root, update } = compile_and_mount(
      `<div class={state.active ? "on" : "off"}>Count: {state.count}</div>`,
      { state }
    );

    const div = root.firstElementChild as HTMLDivElement;
    expect(div.className).toBe('off');
    expect(div.textContent).toBe('Count: 1');

    state.count = 42;
    state.active = true;
    update();

    expect(div.className).toBe('on');
    expect(div.textContent).toBe('Count: 42');
  });

  it('должен корректно переключать ветки <if> / <elif> / <else> в DOM без утечки узлов', () => {
    const state = { mode: 'loading' as 'loading' | 'error' | 'ready', msg: 'OK' };

    const { root, update } = compile_and_mount(
      `<section>
        <if condition={state.mode === 'loading'}><span>Loading...</span></if>
        <elif condition={state.mode === 'error'}><b>Error!</b></elif>
        <else><p>{state.msg}</p></else>
      </section>`,
      { state }
    );

    const section = root.firstElementChild!;
    expect(section.innerHTML).toContain('<span>Loading...</span>');

    state.mode = 'error';
    update();
    expect(section.innerHTML).toContain('<b>Error!</b>');
    expect(section.innerHTML).not.toContain('Loading...');

    state.mode = 'ready';
    update();
    expect(section.innerHTML).toContain('<p>OK</p>');
    expect(section.innerHTML).not.toContain('Error!');

    // Патч внутри активной ветки <else>
    state.msg = 'Updated OK';
    update();
    expect(section.innerHTML).toContain('<p>Updated OK</p>');
  });

  it('должен рендерить и обновлять списки <for> через FlushableCollection', () => {
    const list = new FlushableCollection<{ id: number; text: string }>(
      new FenwickCollection(4)
    );
    list.attach([
      { id: 1, text: 'First' },
      { id: 2, text: 'Second' },
    ]);

    const { root, update } = compile_and_mount(
      `<ul>
        <for select={list}>
          <li>{$it.text}</li>
        </for>
      </ul>`,
      { list }
    );

    const ul = root.firstElementChild!;
    expect(ul.querySelectorAll('li')).toHaveLength(2);
    expect(ul.children[0].textContent).toBe('First');

    list.add({ id: 3, text: 'Third' });
    update();

    expect(ul.querySelectorAll('li')).toHaveLength(3);
    expect(ul.lastElementChild.textContent).toBe('Third');
  });
});
