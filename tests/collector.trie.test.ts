import { describe, it, expect } from 'vitest';
import { Collector } from '@/stillflow-compiler/phases/new.collect/origins/collector';
import { Frame } from '@/stillflow-compiler/phases/new.collect/origins/frame';

describe('Collector PrefixMaskTrie (a.b.c.d.e)', () => {
  const empty_scope = (): Frame => ({ locals: new Set() } as unknown as Frame);

  it('1. Лист a.b.c.d.e включает биты всех своих префиксов сверху вниз', () => {
    const collector = new Collector();
    const scope = empty_scope();

    const mask_a = collector.register('a', scope).mask;
    const mask_ab = collector.register('a.b', scope).mask;
    const mask_abc = collector.register('a.b.c', scope).mask;
    const mask_abcde = collector.register('a.b.c.d.e', scope).mask;

    // Изменение любого префикса (a, a.b, a.b.c) обязано триггерить a.b.c.d.e
    expect((mask_abcde & mask_a) !== 0).toBe(true);
    expect((mask_abcde & mask_ab) !== 0).toBe(true);
    expect((mask_abcde & mask_abc) !== 0).toBe(true);
  });

  it('2. Изменение соседней ветки a.x не инвалидирует a.b.c.d.e, а изменение листа a.b.c.d.e не трогает a.b', () => {
    const collector = new Collector();
    const scope = empty_scope();

    const mask_ab = collector.register('a.b', scope).mask;
    const mask_abcde = collector.register('a.b.c.d.e', scope).mask;
    const mask_ax = collector.register('a.x', scope).mask;

    // Собственный бит листа a.b.c.d.e не входит в маску родителя a.b
    const leaf_only_bit = mask_abcde & ~mask_ab;
    expect(leaf_only_bit).not.toBe(0);
    expect((mask_ab & leaf_only_bit) === 0).toBe(true);

    // Собственный бит a.x не пересекается с a.b.c.d.e
    const ax_only_bit = mask_ax & ~collector.register('a', scope).mask;
    expect((mask_abcde & ax_only_bit) === 0).toBe(true);
  });

  it('3. Вторая ветка (сложные выражения) корректно резолвит префиксы путей', () => {
    const collector = new Collector();
    const scope = empty_scope();

    const mask_streams = collector.register('app_state.streams', scope).mask;
    const mask_expr = collector.register('String(app_state.streams) + " active"', scope).mask;
    const mask_root = collector.register('app_state', scope).mask;

    expect(mask_expr).toBe(mask_streams);
    expect((mask_expr & mask_root) !== 0).toBe(true);
  });

  it('4. Игнорирует локальные переменные и встроенные глобалы (Math, String)', () => {
    const collector = new Collector();
    const scope: Frame = { locals: new Set(['$it']) } as unknown as Frame;

    const mask_local = collector.register('$it.nested.value', scope).mask;
    expect(mask_local).toBe(1);

    const mask_val = collector.register('state.count', scope).mask;
    const mask_math = collector.register('Math.max(state.count, 10)', scope).mask;
    expect(mask_math).toBe(mask_val);
  });
});
