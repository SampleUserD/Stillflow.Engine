import { describe, expect, it } from 'vitest';
import { parseJsx, serializeNode } from './helpers';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import { normalize_tree } from '@/stillflow-compiler/phases/normalize';
import { collect_tree } from '@/stillflow-compiler/phases/collect';
import type { Nodes } from '@/stillflow-compiler/phases/transform/nodes';

const run_collect = (jsx: string) => {
  const raw = convert_babel_to_stillflow(parseJsx(jsx), serializeNode) as Nodes;
  const normalized = normalize_tree(desugar_tree(wrap_stillflow_node(raw)));
  return collect_tree(normalized);
};

describe('Phase 4: collect (AnnotatedNode -> CollectedNode + CollectSummary)', () => {
  it('дедуплицирует одинаковые выражения и классифицирует prop_path vs expr', () => {
    const { tree, summary } = run_collect(`
      <tr class={rowClass}>
        <td>{$it.id}</td>
        <td>{$it.id}</td>
        <td>{$it.label}</td>
      </tr>
    `);

    expect(() => JSON.stringify({ tree, summary })).not.toThrow();

    // $it.id встретился дважды, но в таблице выражений должен быть один раз
    const id_exprs = summary.expressions.filter((e) => e.code === '$it.id');
    expect(id_exprs).toHaveLength(1);

    // Проверяем гранулярную классификацию dirty_checks
    const row_check = summary.dirty_checks.find((d) => d.code === 'rowClass');
    const id_check = summary.dirty_checks.find((d) => d.code === '$it.id');
    const label_check = summary.dirty_checks.find((d) => d.code === '$it.label');

    expect(row_check?.kind).toBe('expr');
    expect(id_check).toMatchObject({ kind: 'prop_path', root_ref: '$it', field_path: ['id'] });
    expect(label_check).toMatchObject({ kind: 'prop_path', root_ref: '$it', field_path: ['label'] });

    // У самого <tr> маска должна покрывать только атрибут class={rowClass}
    expect(tree.collected_meta.node_dirty_mask).toBe(row_check?.mask);
  });

  it('распознаёт обращения к JSX-переменным из <let> как watch_mask и записывает referenced_locals', () => {
    const { tree, summary } = run_collect(`
      <for select={rows}>
        <let it={() => watch($it)} />
        <TableRow item={variable('it')} index={$index} />
      </for>
    `);

    const comp = tree.children[0];
    expect(comp.collected_meta.referenced_locals).toEqual(['it']);

    const watch_check = summary.dirty_checks.find((d) => d.code === "variable('it')");
    expect(watch_check?.kind).toBe('watch_mask');
  });

  it('отслеживает стек предков и останавливает рекурсию на повторяющемся компоненте', () => {
    const { tree } = run_collect(`
      <div class="tree">
        <TreeNode item={root}>
          <Branch>
            <TreeNode item={child}>
              <span>Не должно разворачиваться рекурсивно</span>
            </TreeNode>
          </Branch>
        </TreeNode>
      </div>
    `);

    const outer_tree_node = tree.children[0];
    expect(outer_tree_node.collected_meta.is_recursive_component).toBe(false);
    expect(outer_tree_node.collected_meta.ancestor_components).toEqual([]);

    const branch = outer_tree_node.children[0];
    expect(branch.collected_meta.ancestor_components).toEqual(['TreeNode']);

    const inner_tree_node = branch.children[0];
    expect(inner_tree_node.collected_meta.is_recursive_component).toBe(true);
    expect(inner_tree_node.collected_meta.ancestor_components).toEqual(['TreeNode', 'Branch']);
    expect(inner_tree_node.children).toHaveLength(0);
  });
});
