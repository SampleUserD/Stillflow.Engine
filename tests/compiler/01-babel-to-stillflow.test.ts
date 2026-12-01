import { describe, expect, it } from 'vitest';
import { parseJsx, serializeNode } from './helpers.js';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform/index.js';

describe('Phase 1: conversion (Babel AST -> StillflowNode)', () => {
  it('разбирает ElementNode со статическими, булевыми, динамическими и spread-атрибутами', () => {
    const ast = parseJsx(`
      <button class="btn" disabled data-id={$it.id} {...extraProps}>
        Click me
      </button>
    `);

    const node = convert_babel_to_stillflow(ast, serializeNode) as any;

    expect(() => JSON.stringify(node)).not.toThrow();
    expect(node.kind).toBe('Element');
    expect(node.tag).toBe('button');
    expect(node.attributes).toMatchObject([
      { type: 'static', name: 'class', value: 'btn' },
      { type: 'boolean', name: 'disabled', value: "true" },
      { type: 'expression', name: 'data-id', code: '$it.id', refs: ['$it.id'] },
      { type: 'spread', code: 'extraProps', refs: ['extraProps'] },
    ]);
    expect(node.children).toMatchObject([
      { kind: 'StaticText', value: 'Click me' },
    ]);
  });

  it('различает ComponentNode (с заглавной буквы / MemberExpression) и обычный ElementNode', () => {
    const ast = parseJsx(`
      <div>
        <TableRow item={$it} index={$index} />
        <UI.Badge count={state.unread} />
      </div>
    `);

    const root = convert_babel_to_stillflow(ast, serializeNode) as any;
    expect(root.kind).toBe('Element');
    expect(root.children).toHaveLength(2);

    expect(root.children[0]).toMatchObject({
      kind: 'Component',
      name: 'TableRow',
      props: [
        { type: 'expression', name: 'item', code: '$it', refs: ['$it'] },
        { type: 'expression', name: 'index', code: '$index', refs: ['$index'] },
      ],
      children: []
    });

    expect(root.children[1]).toMatchObject({
      kind: 'Component',
      name: 'UI.Badge',
    });
  });

  it('создаёт DynamicTextNode и извлекает точные цепочки refs в ExpressionNode', () => {
    const ast = parseJsx(`
      <span>User: {$it.profile.name} ({Math.max(state.a, state.b)})</span>
    `);

    const span = convert_babel_to_stillflow(ast, serializeNode) as any;
    expect(span.children).toMatchObject([
      { kind: 'StaticText', value: 'User: ' },
      {
        kind: 'DynamicText',
        value: {
          kind: 'Expression',
          code: '$it.profile.name',
          refs: ['$it.profile.name'],
        },
      },
      { kind: 'StaticText', value: ' (' },
      {
        kind: 'DynamicText',
        value: {
          kind: 'Expression',
          code: 'Math.max(state.a, state.b)',
          refs: ['state.a', 'state.b'],
        },
      },
      { kind: 'StaticText', value: ')' },
    ]);
  });

  it('разворачивает JSXFragment (<>...</>) и пустые выражения {} без мусорных узлов', () => {
    const ast = parseJsx(`
      <ul>
        {/* комментарий */}
        <>
          <li>One</li>
          <li>Two</li>
        </>
      </ul>
    `);

    const ul = convert_babel_to_stillflow(ast, serializeNode) as any;
    expect(ul.children).toHaveLength(2);
    expect(ul.children.map((c: any) => c.tag)).toEqual(['li', 'li']);
  });

  it('отсекает пустые переносы строк JSX, но сохраняет значимый текст', () => {
    const ast = parseJsx(`
      <div>
        
        <span>Text</span>
        
      </div>
    `);

    const div = convert_babel_to_stillflow(ast, serializeNode) as any;
    expect(div.children).toHaveLength(1);
    expect(div.children[0].kind).toBe('Element');
  });
});
