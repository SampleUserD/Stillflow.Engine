import { describe, it, expect } from 'vitest';
import { parse } from '@babel/parser';
import { types } from '@babel/core';
import { transform } from '@/stillflow-vite/dom.pass.transform';
import { SymbolScope, resolve_scopes } from '@/stillflow-vite/vm-compiler/pass.scopes';

function parse_jsx(code: string): types.JSXElement {
  const ast = parse(code, {
    sourceType: 'module',
    plugins: ['jsx', 'typescript'],
  });
  const stmt = ast.program.body[0] as types.ExpressionStatement;
  return stmt.expression as types.JSXElement;
}

describe('Compiler Pass 2: SymbolScope & resolve_scopes', () => {
  it('не должен захватывать переменные уровня модуля (module_scope)', () => {
    const module_scope = new SymbolScope(null);
    module_scope.declare('GLOBAL_CONFIG');

    const component_scope = new SymbolScope(module_scope);
    component_scope.declare('title');

    const if_scope = new SymbolScope(component_scope);

    // Модульная константа не захватывается, параметр компонента — захватывается
    expect(if_scope.is_captured('GLOBAL_CONFIG')).toBe(false);
    expect(if_scope.is_captured('title')).toBe(true);
    expect(component_scope.is_captured('title')).toBe(false);
  });

  it('должен отслеживать реальное использование переменных через mark_used / is_used', () => {
    const module_scope = new SymbolScope(null);
    const component_scope = new SymbolScope(module_scope);
    component_scope.declare('used_prop');
    component_scope.declare('unused_prop');

    const jsx = parse_jsx(`
      <div>
        <if condition={used_prop > 0}>
          <span>{used_prop}</span>
        </if>
      </div>
    `);

    const { root } = transform(jsx, new Map());
    resolve_scopes(root, component_scope);

    expect(component_scope.is_used('used_prop')).toBe(true);
    expect(component_scope.is_used('unused_prop')).toBe(false);
  });

  it('должен захватывать параметры компонента внутрь <if> / <elif> / <else>', () => {
    const module_scope = new SymbolScope(null);
    module_scope.declare('MODULE_CONST');

    const component_scope = new SymbolScope(module_scope);
    component_scope.declare('depth');
    component_scope.declare('node');

    const jsx = parse_jsx(`
      <div>
        <if condition={depth === 0 && MODULE_CONST}>
          <span>{node.label}</span>
        </if>
        <else>
          <span>Nested</span>
        </else>
      </div>
    `);

    const { root } = transform(jsx, new Map());
    resolve_scopes(root, component_scope);

    if (root.kind === 'Element') {
      const if_node = root.children[0];
      expect(if_node.kind).toBe('If');
      expect(Array.from(if_node.meta.scope.captures).sort()).toEqual(['depth', 'node']);
    }
  });

  it('не должен пробрасывать локальные $it и $index цикла <for> наружу как captures', () => {
    const module_scope = new SymbolScope(null);
    const component_scope = new SymbolScope(module_scope);
    component_scope.declare('items');

    const jsx = parse_jsx(`
      <ul>
        <for select={items}>
          <li>{$index}: {$it.name}</li>
        </for>
      </ul>
    `);

    const { root } = transform(jsx, new Map());
    const root_captures = resolve_scopes(root, component_scope);

    expect(root_captures.size).toBe(0);
    if (root.kind === 'Element') {
      const for_node = root.children[0];
      expect(for_node.kind).toBe('For');
      // $it и $index объявлены внутри самого <for>, поэтому не попадают в его внешние captures
      expect(for_node.meta.scope.captures.has('$it')).toBe(false);
      expect(for_node.meta.scope.captures.has('$index')).toBe(false);
    }
  });
});
