import { describe, expect, it } from 'vitest';
import { parseJsx, serializeNode } from './helpers';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import type { Nodes } from '@/stillflow-compiler/phases/transform/nodes';

const runDesugar = (jsx: string) => {
  const raw = convert_babel_to_stillflow(parseJsx(jsx), serializeNode) as Nodes;
  return desugar_tree(wrap_stillflow_node(raw));
};

describe('Phase 2: desugaring (Nodes -> AnnotatedNode)', () => {
  it('извлекает <let ... /> из children в meta.localVars и убирает сам тег из рендера', () => {
    const tree = runDesugar(`
      <div class="box">
        <let it={() => watch($it)} count={state.total} />
        <span>Hello</span>
      </div>
    `);

    expect(() => JSON.stringify(tree)).not.toThrow();
    expect(tree.desugar_meta.declarations).toMatchObject([
      { name: 'it', initializer: '() => watch($it)', refs: ['watch', '$it'] },
      { name: 'count', initializer: 'state.total', refs: ['state.total'] },
    ]);
    expect(tree.children).toHaveLength(1);
    expect(tree.children[0].node).toMatchObject({ kind: 'Element', tag: 'span' });
  });

  it('группирует цепочку <if> / <elif> / <else> и закрывает её после <else>', () => {
    const tree = runDesugar(`
      <div>
        <if condition={mode === 'a'}><span>A</span></if>
        <elif condition={mode === 'b'}><span>B</span></elif>
        <else><span>Default</span></else>
        <else><span>OrphanElse</span></else>
      </div>
    `);

    expect(tree.children).toHaveLength(2);

    const ifChain = tree.children[0];
    expect(ifChain.verdicts.kind).toBe('if');
    expect(ifChain.desugar_meta.branches).toHaveLength(3);
    expect(ifChain.desugar_meta.branches?.[0].condition).toBe("mode === 'a'");
    expect(ifChain.desugar_meta.branches?.[1].condition).toBe("mode === 'b'");
    expect(ifChain.desugar_meta.branches?.[2].condition).toBeNull();

    // Второй <else> не приклеился к уже закрытой цепочке
    expect(tree.children[1].node).toMatchObject({ kind: 'Element', tag: 'else' });
  });

  it('выделяет события sf:* в meta.events и ставит вердикт isDelegatedEvent', () => {
    const tree = runDesugar(`
      <button class="btn" sf:click={[onRemove, $index]} sf:scroll={onScroll}>
        Delete
      </button>
    `);

    expect(tree.verdicts.is_delegated_event).toBe(true);
    expect(tree.verdicts.has_dynamic_bindings).toBe(true);
    expect(tree.desugar_meta.clean_attributes).toMatchObject([{ type: 'static', name: 'class', value: 'btn' }]);
    expect(tree.desugar_meta.events).toMatchObject([
      { name: 'click', delegated: true, refs: ['onRemove', '$index'] },
      { name: 'scroll', delegated: false, refs: ['onScroll'] },
    ]);
  });

  it('обрабатывает <for select={...}> и пробрасывает loopScope во вложенные узлы и компоненты', () => {
    const tree = runDesugar(`
      <ul>
        <for select={state.rows}>
          <li>
            <TableRow item={$it} index={$index} />
          </li>
        </for>
      </ul>
    `);

    const forNode = tree.children[0];
    expect(forNode.verdicts.kind).toBe('for');
    expect(forNode.desugar_meta.for_specs).toMatchObject({
      select_code: 'state.rows',
      select_refs: ['state.rows'],
      item_name: '$it',
      index_name: '$index',
    });

    const liNode = forNode.children[0];
    expect(liNode.verdicts.is_inside_loop).toBe(true);
    expect(liNode.desugar_meta.loop_scope).toMatchObject({ item_name: '$it', index_name: '$index' });

    const compNode = liNode.children[0];
    expect(compNode.verdicts.kind).toBe('Component');
    expect(compNode.verdicts.is_inside_loop).toBe(true);
  });
});
