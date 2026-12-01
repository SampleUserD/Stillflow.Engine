import { describe, expect, it } from 'vitest';
import { parseJsx, serializeNode } from './helpers';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import { normalize_tree } from '@/stillflow-compiler/phases/normalize';
import type { Nodes } from '@/stillflow-compiler/phases/transform/nodes';

const runNormalize = (jsx: string) => {
  const raw = convert_babel_to_stillflow(parseJsx(jsx), serializeNode) as Nodes;
  return normalize_tree(desugar_tree(wrap_stillflow_node(raw)));
};

describe('Phase 3: normalize (merge text & cloneNode verdicts)', () => {
  it('склеивает соседние StaticTextNode в один узел', () => {
    const tree = runNormalize(`
      <p>
        <>Hello </>
        <>world!</>
      </p>
    `);

    expect(tree.children).toHaveLength(1);
    expect(tree.children[0].node).toMatchObject({ kind: 'StaticText', value: 'Hello world!' });
    expect(tree.verdicts.is_static_subtree).toBe(true);
    expect(tree.verdicts.can_clone_template).toBe(true);
  });

  it('выставляет canCloneTemplate: true для поддеревьев с лёгкой динамикой (для cloneNode(true))', () => {
    const row = runNormalize(`
      <tr class="row">
        <td>{$it.id}</td>
        <td><a sf:click={onSelect}>{$it.label}</a></td>
      </tr>
    `);

    console.log(row)

    expect(row.verdicts.is_static_subtree).toBe(false);
    expect(row.verdicts.can_clone_template).toBe(true);
  });

  it('запрещает canCloneTemplate на родителе, если внутри есть <for> или <if>, но разрешает внутри ветки', () => {
    const container = runNormalize(`
      <div>
        <if condition={ready}>
          <span class="badge">{status}</span>
        </if>
      </div>
    `);

    expect(container.verdicts.can_clone_template).toBe(false);
    const ifNode = container.children[0];
    expect(ifNode.verdicts.can_clone_template).toBe(false);
    expect(ifNode.desugar_meta.branches?.[0]?.children[0].verdicts.can_clone_template).toBe(true);
  });
});
