import { describe, expect, it } from 'vitest';
import { parseJsx, serializeNode } from './helpers';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import { normalize_tree } from '@/stillflow-compiler/phases/normalize';
import { collect_tree } from '@/stillflow-compiler/phases/collect';
import { lower_to_program } from '@/stillflow-compiler/phases/lowering';
import { emit_dom_from_program } from '@/stillflow-compiler/codegen/dom';
import type { Nodes } from '@/stillflow-compiler/phases/transform/nodes';

const compile_jsx_to_dom = (jsx: string): string => {
  const raw = convert_babel_to_stillflow(parseJsx(jsx), serializeNode) as Nodes;
  const normalized = normalize_tree(desugar_tree(wrap_stillflow_node(raw)));
  const { tree, summary } = collect_tree(normalized, new Map(), () => {
    return undefined as any
  });
  const program = lower_to_program(tree, summary);
  return emit_dom_from_program(program).body_code;
};

describe('E2E: JSX -> 5-phase IR -> DOM Codegen', () => {
  it('компилирует таблицу js-framework-benchmark в cloneNode(true) + exclusive for + побитовый patch', () => {
    const js = compile_jsx_to_dom(`
      <table class="table table-hover">
        <tbody>
          <for select={rows}>
            <let it={() => watch($it)} />
            <tr class={$it.selected ? 'danger' : ''}>
              <td class="col-md-1">{$it.id}</td>
              <td class="col-md-4"><a sf:click={[onSelect, $it.id]}>{$it.label}</a></td>
            </tr>
          </for>
        </tbody>
      </table>
    `);

    // Выводим в консоль для визуального контроля чистоты выхода
    console.log('\n--- Generated DOM Code ---\n' + js + '\n--------------------------\n');

    // 1. Статический шаблон строки подготовлен для cloneNode(true)
    expect(js).toContain('document.createElement(\'template\')');
    expect(js).toContain('.cloneNode(true)');

    // 2. Прямая навигация к динамическим узлам через firstChild / nextSibling
    expect(js).toContain('.firstChild.firstChild');
    expect(js).toContain('.firstChild.nextSibling.firstChild');

    // 3. Эксклюзивный fast-path для единственного <for> внутри <tbody> без CREATE_ANCHOR
    expect(js).toContain('__mount_for_exclusive(');
    expect(js).toContain('__patch_for_exclusive(');

    // 4. Локальная переменная из <let> сгенерирована в замыкании строки
    expect(js).toContain('const __local_it = (() => watch($it))();');

    // 5. Делегирование события и побитовый GUARD_DIRTY
    expect(js).toContain('__delegate(');
    expect(js).toContain('if (__dirty &');
  });

  it('корректно генерирует anchored-режим для двух <for> подряд и цепочку <if>/<elif>/<else>', () => {
    const js = compile_jsx_to_dom(`
      <div>
        <for select={pinned}><span>{$it}</span></for>
        <for select={regular}><span>{$it}</span></for>
        <if condition={status === 'ok'}><b>OK</b></if>
        <elif condition={status === 'warn'}><i>Warn</i></elif>
        <else><u>Err</u></else>
      </div>
    `);

    expect(js).toContain('__mount_for_anchored(');
    expect(js).toContain('__mount_if_anchored(');
    expect(js).toContain('__patch_if_anchored(');
  });
});
