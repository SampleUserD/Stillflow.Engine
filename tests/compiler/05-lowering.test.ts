import { describe, expect, it } from 'vitest';
import { parseJsx, serializeNode } from './helpers';
import { convert_babel_to_stillflow } from '@/stillflow-compiler/phases/transform';
import { desugar_tree, wrap_stillflow_node } from '@/stillflow-compiler/phases/desugaring';
import { normalize_tree } from '@/stillflow-compiler/phases/normalize';
import { collect_tree } from '@/stillflow-compiler/phases/collect';
import { lower_to_program } from '@/stillflow-compiler/phases/lowering';
import type { Nodes } from '@/stillflow-compiler/phases/transform/nodes';

const compile_to_program = (jsx: string) => {
  const raw = convert_babel_to_stillflow(parseJsx(jsx), serializeNode) as Nodes;
  const normalized = normalize_tree(desugar_tree(wrap_stillflow_node(raw)));
  const { tree, summary } = collect_tree(normalized, new Map(), () => {
    return undefined as any
  });
  return lower_to_program(tree, summary);
};

describe('Phase 5: lowering (CollectedNode -> ProgramModule)', () => {
  it('генерирует INSTANTIATE_BLUEPRINT и числовые пути CHILD_AT для лёгкой динамики', () => {
    const program = compile_to_program(`
      <tr class="row">
        <td>{$it.id}</td>
        <td><a sf:click={onSelect}>{$it.label}</a></td>
      </tr>
    `);

    const json = JSON.stringify(program);
    expect(json).not.toContain('firstChild');
    expect(json).not.toContain('innerHTML');

    expect(program.blueprints).toHaveLength(1);
    const root_sp = program.subprograms[0];

    expect(root_sp.mount).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ op: 'INSTANTIATE_BLUEPRINT', dst: 0, blueprint_id: 0 }),
        expect.objectContaining({ op: 'CHILD_AT', src: 0, index_path: [0, 0] }),
        expect.objectContaining({ op: 'CHILD_AT', src: 0, index_path: [1, 0] }),
        expect.objectContaining({ op: 'CHILD_AT', src: 0, index_path: [1, 0, 0] }),
      ])
    );
  });

  it('использует fast-path mode: "exclusive" без CREATE_ANCHOR, когда <for> — единственный ребёнок родителя', () => {
    const program = compile_to_program(`
      <tbody>
        <for select={rows}>
          <tr><td>{$it.id}</td></tr>
        </for>
      </tbody>
    `);

    const root_sp = program.subprograms[0];
    expect(root_sp.mount.some((op) => op.op === 'CREATE_ANCHOR')).toBe(false);
    expect(root_sp.mount).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ op: 'MOUNT_FOR', mode: 'exclusive', anchor: 0 }),
      ])
    );
  });

  it('автоматически переключается в mode: "anchored" с CREATE_ANCHOR, когда идут два <for> подряд', () => {
    const program = compile_to_program(`
      <ul>
        <for select={pinned}><li>{$it.title}</li></for>
        <for select={regular}><li>{$it.title}</li></for>
      </ul>
    `);

    const root_sp = program.subprograms[0];
    const anchors = root_sp.mount.filter((op) => op.op === 'CREATE_ANCHOR');
    const fors = root_sp.mount.filter((op) => op.op === 'MOUNT_FOR') as { op: 'MOUNT_FOR', anchor: number }[];

    expect(anchors).toHaveLength(2);
    expect(fors).toHaveLength(2);
    expect(fors[0]).toMatchObject({ mode: 'anchored' });
    expect(fors[1]).toMatchObject({ mode: 'anchored' });
    expect(fors[0].anchor).not.toBe(fors[1].anchor);
  });

  it('сливает соседние инструкции PATCH с одинаковой битовой маской под один GUARD_DIRTY', () => {
    const program = compile_to_program(`
      <div data-title={shared} title={shared}>
        <span>{shared}</span>
      </div>
    `);

    const root_sp = program.subprograms[0];
    const guards = root_sp.patch.filter((op) => op.op === 'GUARD_DIRTY');
    expect(guards).toHaveLength(1);
    expect(guards[0]).toMatchObject({ op: 'GUARD_DIRTY', skip_count: 3 });
  });
});
