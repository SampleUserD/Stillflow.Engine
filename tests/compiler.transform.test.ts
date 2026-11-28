import { describe, it, expect } from 'vitest';
import { parse } from '@babel/parser';
import { types } from '@babel/core';
import { transform } from '@/stillflow-vite/dom.pass.transform';
import { Component } from '@/stillflow-vite/vm-abstract/vm.target';

function parse_jsx(code: string): types.JSXElement {
  const ast = parse(code, {
    sourceType: 'module',
    plugins: ['jsx', 'typescript'],
  });
  const stmt = ast.program.body[0] as types.ExpressionStatement;
  return stmt.expression as types.JSXElement;
}

describe('Compiler Pass 1: JSX -> StillflowNode (transform)', () => {
  it('должен разделять статические атрибуты, динамические свойства и sf:* события-кортежи', () => {
    const jsx = parse_jsx(`
      <button id="btn-1" class={is_active ? "active" : ""} sf:click={[on_click, item]}>
        Label
      </button>
    `);

    const { root } = transform(jsx, new Map());

    expect(root.kind).toBe('Element');
    if (root.kind === 'Element') {
      expect(root.tag).toBe('button');
      expect(root.static_properties).toEqual({ id: 'btn-1' });
      expect(root.dynamic_properties.className.code).toContain('is_active');
      expect(root.dynamic_properties.className.refs).toEqual(['is_active']);
      expect(root.delegated_events.click.handler.code).toBe('on_click');
      expect(root.delegated_events.click.data.code).toBe('item');
    }
  });

  it('должен склеивать цепочку <if> / <elif> / <else> в единый IfNode', () => {
    const jsx = parse_jsx(`
      <div>
        <if condition={step === 1}><span>One</span></if>
        <elif condition={step === 2}><span>Two</span></elif>
        <else><span>Other</span></else>
      </div>
    `);

    const { root } = transform(jsx, new Map());

    expect(root.kind).toBe('Element');
    if (root.kind === 'Element') {
      expect(root.children).toHaveLength(1);
      const if_node = root.children[0];
      expect(if_node.kind).toBe('If');

      if (if_node.kind === 'If') {
        expect(if_node.branches).toHaveLength(3);
        expect(if_node.branches[0].condition?.code).toBe('step === 1');
        expect(if_node.branches[1].condition?.code).toBe('step === 2');
        expect(if_node.branches[2].condition).toBeUndefined();
      }
    }
  });

  it('должен выбрасывать ошибку при нарушении порядка <elif> и <else>', () => {
    const orphan_else = parse_jsx(`<div><else><span>Bad</span></else></div>`);
    expect(() => transform(orphan_else, new Map())).toThrow('<else> must immediately follow');

    const elif_after_else = parse_jsx(`
      <div>
        <if condition={a}><span>A</span></if>
        <else><span>B</span></else>
        <elif condition={c}><span>C</span></elif>
      </div>
    `);
    expect(() => transform(elif_after_else, new Map())).toThrow('Unexpected <elif> after <else>');
  });

  it('должен распознавать вызовы пользовательских компонентов как CallNode', () => {
    const raw_components = new Map<string, Component>();
    const row_jsx = parse_jsx(`<tr><td>{item.label}</td></tr>`);

    raw_components.set('Row', {
      name: 'Row',
      parameters: { ids: ['item'], defaults: {} },
      body: row_jsx,
    } as unknown as Component);

    const root_jsx = parse_jsx(`
      <table>
        <for select={rows}>
          <Row item={$it} />
        </for>
      </table>
    `);

    const { root, components } = transform(root_jsx, raw_components);

    expect(components.has('Row')).toBe(true);
    if (root.kind === 'Element' && root.children[0].kind === 'For') {
      const call_node = root.children[0].body[0];
      expect(call_node.kind).toBe('Call');
    }
  });
});
