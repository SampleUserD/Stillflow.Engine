import { describe, it, expect } from 'vitest';
import { FenwickCollection } from '../src/stillflow-collection/fenwick';
import { FlushableCollection } from '../src/stillflow-collection/flushable';
import { as_logical, as_physical } from '../src/stillflow-collection/index';

describe('FenwickCollection', () => {
  it('должен добавлять элементы через add/attach и автоматически расширять дерево Фенвика', () => {
    const col = new FenwickCollection<string>(2);

    col.add('a');
    col.add('b');
    col.add('c');
    col.attach(['d', 'e', 'f']);

    expect(col.$size).toBe(6);
    expect(col.$capacity).toBeGreaterThan(6);
    expect(col.at(as_logical(0))).toBe('a');
    expect(col.at(as_logical(5))).toBe('f');
  });

  it('должен корректно преобразовывать логические и физические индексы после удалений', () => {
    const col = new FenwickCollection<string>(8);
    col.attach(['row-0', 'row-1', 'row-2', 'row-3', 'row-4']);

    // Удаляем элементы с логическими индексами 1 ('row-1') и 3 ('row-3' -> после первого удаления стал логическим 2)
    col.remove(as_logical(1));
    col.remove(as_logical(2));

    expect(col.$size).toBe(3);
    expect(col.at(as_logical(0))).toBe('row-0');
    expect(col.at(as_logical(1))).toBe('row-2');
    expect(col.at(as_logical(2))).toBe('row-4');

    // Проверяем обратное отображение физического индекса в логический
    expect(col.$to_logical(as_physical(0))).toBe(0);
    expect(col.$to_logical(as_physical(2))).toBe(1);
    expect(col.$to_logical(as_physical(4))).toBe(2);
  });

  it('должен корректно работать с swap, set, mutate и shrink', () => {
    const col = new FenwickCollection<{ id: number; label: string }>(4);
    col.attach([
      { id: 1, label: 'first' },
      { id: 2, label: 'second' },
      { id: 3, label: 'third' },
    ]);

    col.remove(as_logical(0));
    col.swap(as_logical(0), as_logical(1));

    expect(col.at(as_logical(0)).label).toBe('third');
    expect(col.at(as_logical(1)).label).toBe('second');

    col.mutate(as_logical(0), (item) => {
      item.label = 'mutated';
    });
    expect(col.at(as_logical(0)).label).toBe('mutated');

    // После shrink физические и логические индексы выравниваются
    col.shrink();
    expect(col.$size).toBe(2);
    expect(col.at(as_logical(0)).label).toBe('mutated');
    expect(col.at(as_logical(1)).label).toBe('second');
  });

  it('должен корректно сбрасывать состояние при clear() и принимать новые элементы после этого', () => {
    const col = new FenwickCollection<number>(4);
    col.attach([10, 20, 30]);
    col.remove(as_logical(1));

    col.clear();
    expect(col.$size).toBe(0);

    col.attach([100, 200]);
    expect(col.$size).toBe(2);
    expect(col.at(as_logical(0))).toBe(100);
    expect(col.at(as_logical(1))).toBe(200);
  });
});

describe('FlushableCollection (Double-Buffered Delta)', () => {
  it('должен накапливать addes, updates и swaps и очищать фронт-буфер после flush()', () => {
    const flushable = new FlushableCollection<string>(new FenwickCollection<string>(8));

    flushable.add('one');
    flushable.attach(['two', 'three']);
    flushable.set(1, 'TWO');
    flushable.swap(0, 2);

    const delta1 = flushable.flush();
    expect(delta1.addes).toBe(3);
    expect(delta1.updates.get(as_logical(1))).toBe('TWO');
    expect(delta1.swaps.size).toBe(1);
    expect(delta1.clears).toBe(false);
    expect(delta1.replaces).toBe(false);

    // Повторный flush без мутаций должен вернуть пустую дельту
    const delta2 = flushable.flush();
    expect(delta2.addes).toBe(0);
    expect(delta2.updates.size).toBe(0);
    expect(delta2.swaps.size).toBe(0);
  });

  it('должен схлопывать clear() + attach() в единый флаг replaces = true', () => {
    const flushable = new FlushableCollection<number>(new FenwickCollection<number>(4));
    flushable.attach([1, 2, 3]);
    flushable.flush();

    // Симулируем replace_rows: clear + attach в одном батче
    flushable.clear();
    flushable.attach([4, 5, 6, 7]);

    const delta = flushable.flush();
    expect(delta.replaces).toBe(true);
    expect(delta.clears).toBe(false);
    expect(delta.addes).toBe(0);
    expect(flushable.size).toBe(4);
  });

  it('должен выставлять clears = true и replaces = false при чистом clear() без добавления новых элементов', () => {
    const flushable = new FlushableCollection<number>(new FenwickCollection<number>(4));
    flushable.attach([1, 2]);
    flushable.flush();

    flushable.clear();
    const delta = flushable.flush();

    expect(delta.clears).toBe(true);
    expect(delta.replaces).toBe(false);
    expect(delta.addes).toBe(0);
  });
});
