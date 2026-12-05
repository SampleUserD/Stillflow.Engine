import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { dom as dom_target } from '@/targets.index';
import {
  __mount_for_exclusive,
  __patch_for_exclusive,
  __mount_if,
  __patch_for,
  __patch_if,
  __mount_for
} from '@/index';
import { __delegate, __delegate_list } from '@/index';
import { collections } from '@/index';

import * as node_module from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as parser from '@babel/parser'
import * as babel from '@babel/core'

interface Row {
  id: number;
  label: string;
}

import { transformSync } from '@babel/core';
import StillflowTargets from '@/stillflow-compiler/targets.plugin'; // путь к твоему Babel-плагину

function compile_tsx_for_test(tsx_source: string): string {
  const result = transformSync(tsx_source, {
    filename: 'test.tsx',
    presets: ['@babel/preset-typescript'],
    plugins: [
      '@babel/plugin-syntax-jsx',
      StillflowTargets({
        node_module,
        fs,
        path,
        parser,
        babel
      }, {
        targets: {
          0: dom_target
        }
      })
    ],
  });

  if (!result?.code) {
    throw new Error('Babel compilation failed');
  }

  // Вырезаем import-строки рантайма (мы передаём хелперы аргументами в new Function)
  return result.code.replace(/^import\s+.*?;\s*$/gm, '');
}


/** Вспомогательный раннер: компилирует TSX-компонент и исполняет его в изолированном JSDOM */
function mount_compiled<TScope extends Record<string, unknown>>(
  tsx_source: string,
  entry_name: string,
  scope: TScope
) {
  const dom = new JSDOM('<!DOCTYPE html><body><div id="app"></div></body>');
  const prev_doc = globalThis.document;
  (globalThis as any).document = dom.window.document;

  // Адаптируй вызов под сигнатуру твоего входного compile_stillflow(sf, entry_name)
  const compiled_js = compile_tsx_for_test(tsx_source);

  const runtime_scope: Record<string, unknown> = {
    __mount_for_exclusive,
    __patch_for_exclusive,
    __mount_for,
    __patch_for,
    __mount_if,
    __patch_if,
    __delegate,
    __delegate_list,
    ...scope,
  };

  const arg_names = Object.keys(runtime_scope);
  const arg_values = Object.values(runtime_scope);

  // Оборачиваем сгенерированный модуль/функцию в фабрику
  const factory = new Function(
    ...arg_names,
    `${compiled_js}\nreturn ${entry_name};`
  )(...arg_values);

  const container = dom.window.document.getElementById('app')!;
  const mount = factory();
  const patch = typeof mount === 'function' ? mount(container) : mount;

  return {
    dom,
    container,
    patch: (dirty = -1) => patch(dirty),
    compiled_js,
    cleanup: () => {
      (globalThis as any).document = prev_doc;
    },
  };
}

describe('Stillflow Compiler E2E (JSDOM + Runtime)', () => {
  it('1. Собирает таблицу через SoA + DocumentFragment (одна вставка на батч)', () => {
    const rows = collections.Flushable.fenwick<Row>();
    const state = { selected: -1 };

    const src = `
      function RowItem(item: Row, idx: number, onSelect: (id: number) => void) {
        return (
          <tr class={state.selected === item.id ? 'danger' : ''}>
            <td>{item.id}</td>
            <td><a sf:click={[onSelect, item.id]}>{item.label}</a></td>
          </tr>
        );
      }

      function App() {
        const select = (id: number) => {
          state.selected = id;
        };
        return $(
          <table>
            <tbody>
              <for select={rows}>
                <RowItem item={$it} idx={$index} onSelect={select} />
              </for>
            </tbody>
          </table>
        );
      }
    `;

    const app = mount_compiled(src, 'App', { rows, state });

    try {
      const tbody = app.container.querySelector('tbody')!;
      let insert_calls = 0;
      const orig_insert = tbody.insertBefore.bind(tbody);
      tbody.insertBefore = ((...args: Parameters<typeof orig_insert>) => {
        insert_calls++;
        return orig_insert(...args);
      }) as typeof tbody.insertBefore;

      rows.deserialize([
        { id: 1, label: 'alpha' },
        { id: 2, label: 'beta' },
        { id: 3, label: 'gamma' },
      ]);
      app.patch(-1);

      expect(tbody.querySelectorAll('tr').length).toBe(3);
      // Батчинг через DocumentFragment: только 1 обращение к живому tbody!
      expect(insert_calls).toBe(1);
    } finally {
      app.cleanup();
    }
  });

  it('2. Точечно обновляет только изменённое поле по ключу touch_field(id, "label") без трогания className', () => {
    const rows = collections.Flushable.fenwick<Row>();
    const state = { selected: 1 };

    const src = `
      function App() {
        return $(
          <table>
            <tbody>
              <for select={rows}>
                <tr class={state.selected === $it.id ? 'danger' : ''}>
                  <td>{$it.id}</td>
                  <td>{$it.label}</td>
                </tr>
              </for>
            </tbody>
          </table>
        );
      }
    `;

    const app = mount_compiled(src, 'App', { rows, state });

    try {
      rows.deserialize([
        { id: 1, label: 'first' },
        { id: 2, label: 'second' },
      ]);
      app.patch(-1);

      const mutations: MutationRecord[] = [];
      const observer = new app.dom.window.MutationObserver((list) => {
        mutations.push(...list);
      });
      const tbody = app.container.querySelector('tbody')!;
      observer.observe(tbody, {
        attributes: true,
        characterData: true,
        subtree: true,
      });

      // Меняем только label у второй строки
      const item = rows.at(1);
      item.label = 'second !!!';
      rows.touch_field(1, 'label');
      app.patch(-1);

      const records = observer.takeRecords();
      observer.disconnect();

      expect(tbody.querySelectorAll('tr')[1].children[1].textContent).toBe('second !!!');
      // Должна измениться только текстовая нода, атрибуты class не должны дёргаться!
      expect(records.some((r) => r.type === 'attributes')).toBe(false);
      expect(records.some((r) => r.type === 'characterData')).toBe(true);
    } finally {
      app.cleanup();
    }
  });

  it('3. Поднимает делегированные события (__delegate_list) и корректно работает после swap и remove', () => {
    const rows = collections.Flushable.fenwick<Row>();
    const clicked: number[] = [];

    const src = `
      function App() {
        const handle = (_: any, id: number) => clicked.push(id);
        return $(
          <ul>
            <for select={rows}>
              <li>
                <button sf:click={[handle, $it.id]}>{$it.label}</button>
              </li>
            </for>
          </ul>
        );
      }
    `;

    const app = mount_compiled(src, 'App', { rows, clicked });

    try {
      rows.deserialize([
        { id: 10, label: 'A' },
        { id: 20, label: 'B' },
        { id: 30, label: 'C' },
      ]);
      app.patch(-1);

      // Меняем местами 0 и 2, затем удаляем 1
      rows.swap(0, 2);
      app.patch(-1);
      rows.remove(1);
      app.patch(-1);

      const buttons = app.container.querySelectorAll('button');
      expect(buttons.length).toBe(2);
      expect(buttons[0].textContent).toBe('C');
      expect(buttons[1].textContent).toBe('A');

      // Кликаем по первой кнопке (после swap там id=30)
      buttons[0].dispatchEvent(new app.dom.window.MouseEvent('click', { bubbles: true }));
      expect(clicked).toEqual([30]);
    } finally {
      app.cleanup();
    }
  });

  it('4. Корректно переключает ветки <if> / <else> и монтирует/размонтирует содержимое', () => {
    const state = { flag: true, text: 'Hello' };

    const src = `
      function App() {
        return $(
          <div class="box">
            <if condition={state.flag}>
              <span>{state.text}</span>
            </if>
            <else>
              <em>Fallback</em>
            </else>
          </div>
        );
      }
    `;

    const app = mount_compiled(src, 'App', { state });

    try {
      expect(app.container.querySelector('span')?.textContent).toBe('Hello');
      expect(app.container.querySelector('em')).toBeNull();

      state.flag = false;
      app.patch(-1);

      expect(app.container.querySelector('span')).toBeNull();
      expect(app.container.querySelector('em')?.textContent).toBe('Fallback');
    } finally {
      app.cleanup();
    }
  });

  it('5. Корректно монтирует и обновляет рекурсивный компонент <TreeNode /> на любую глубину', () => {
    function createFlushable<T>(initial: T[] = []) {
      const collection = collections.Flushable.fenwick<T>(16)

      collection.attach(initial)

      return collection
    }

    const code = `
      function TreeNode(node) {
        return (
          <li class="tree-node">
            <span>{node.title}</span>
            <if condition={node.children && node.children.size > 0}>
              <ul>
                <for select={node.children}>
                  <TreeNode node={$it} />
                </for>
              </ul>
            </if>
          </li>
        );
      }

      function App() {
        return $(
          <ul class="root-tree">
            <TreeNode node={state.tree} />
          </ul>
        );
      }
    `;

    const children_l2 = createFlushable([{ title: 'Leaf 1.1', children: null }]);
    const children_l1 = createFlushable([{ title: 'Branch 1', children: children_l2 }]);
    const state = {
      tree: { title: 'Root', children: children_l1 },
    };

    const app = mount_compiled(code, 'App', { state, createFlushable });

    try {
      const texts = Array.from(app.container.querySelectorAll('span')).map((el) => el.textContent);
      expect(texts).toEqual(['Root', 'Branch 1', 'Leaf 1.1']);

      children_l2.mutate_field(0, 'title', value => `${value} Update`)

      app.patch()

      const texts_updated = Array.from(app.container.querySelectorAll('span')).map((el) => el.textContent);
      expect(texts_updated).toEqual(['Root', 'Branch 1', 'Leaf 1.1 Update']);
    } finally {
      app.cleanup();
    }
  });

  it('6. Обновляет узлы и вложенные списки рекурсивного компонента <TreeNode /> на 3+ уровнях глубины', () => {
    interface NodeData {
      title: string;
      children: ReturnType<typeof collections.Flushable.fenwick<NodeData>>;
    }

    const grandChild: NodeData = {
      title: 'Level 3 (initial)',
      children: collections.Flushable.fenwick<NodeData>(),
    };
    const child: NodeData = {
      title: 'Level 2',
      children: collections.Flushable.fenwick<NodeData>(),
    };
    const state = {
      tree: {
        title: 'Level 1 (Root)',
        children: collections.Flushable.fenwick<NodeData>(),
      } as NodeData,
    };

    state.tree.children.add(child)
    child.children.add(grandChild)

    const src = `
    function TreeNode(node) {
      return (
        <li class="tree-node">
          <span>{node.title}</span>
          <if condition={node.children && node.children.size > 0}>
            <ul>
              <for select={node.children}>
                <TreeNode node={$it} />
              </for>
            </ul>
          </if>
        </li>
      );
    }

    function App() {
      return $(
        <ul class="root-tree">
          <TreeNode node={state.tree} />
        </ul>
      );
    }
  `;

    const app = mount_compiled(src, 'App', { state });

    try {
      expect(app.container.textContent).toContain('Level 3 (initial)');

      // 1. Точечно обновляем заголовок на 3-м уровне рекурсии
      grandChild.title = 'Level 3 (UPDATED)';
      child.children.touch_field(0, 'title');
      app.patch();

      expect(app.container.textContent).toContain('Level 3 (UPDATED)');

      // 2. Добавляем 4-й уровень вложенности динамически в узел 3-го уровня
      const greatGrandChild: NodeData = {
        title: 'Level 4 (NEW)',
        children: collections.Flushable.fenwick<NodeData>(),
      };
      grandChild.children.add(greatGrandChild);
      app.patch();

      expect(app.container.textContent).toContain('Level 4 (NEW)');
    } finally {
      app.cleanup();
    }
  });
});
