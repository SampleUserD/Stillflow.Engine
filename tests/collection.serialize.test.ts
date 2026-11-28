import { describe, it, expect } from 'vitest';
import { serialize, deserialize } from '@/stillflow-serialize';
import { FlushableCollection } from '@/stillflow-collection/flushable';
import { as_logical } from '@/stillflow-collection';

describe('State & Collection Serialization (serialize / deserialize)', () => {
  it('должен сериализовать Map и вложенную FenwickCollection с дырками в плоский DTO-объект', () => {
    const items = FlushableCollection.fenwick<{ id: number; title: string }>(8);
    items.attach([
      { id: 1, title: 'First' },
      { id: 2, title: 'Deleted' },
      { id: 3, title: 'Third' },
    ]);
    items.remove(as_logical(1)); // оставляем "дырку" в дереве Фенвика

    const state = new Map<string, any>([
      ['count', 7],
      ['items', items],
      ['helper', () => 'ignored'],
    ]);

    const dto = serialize(state);

    expect(dto).toEqual({
      count: 7,
      items: [
        { id: 1, title: 'First' },
        { id: 3, title: 'Third' },
      ],
    });
    expect('helper' in dto).toBe(false);
  });

  it('должен десериализовать плоский снимок обратно в Map и FlushableCollection с флагом replaces = true', () => {
    const items = FlushableCollection.fenwick<{ id: number; title: string }>(4);
    items.add({ id: 99, title: 'Old' });
    items.flush(); // сбрасываем начальную дельту

    const state = new Map<string, any>([
      ['count', 0],
      ['items', items],
    ]);

    deserialize(state, {
      count: 42,
      items: [
        { id: 10, title: 'Restored A' },
        { id: 20, title: 'Restored B' },
      ],
    });

    expect(state.get('count')).toBe(42);
    expect(items.size).toBe(2);
    expect(items.at(0)).toEqual({ id: 10, title: 'Restored A' });
    expect(items.at(1)).toEqual({ id: 20, title: 'Restored B' });

    // Проверяем, что FlushableCollection выставила replaces = true для перерисовки UI
    const delta = items.flush();
    expect(delta.replaces).toBe(true);
  });

  it('должен корректно сериализовать и восстанавливать ArrayCollection', () => {
    const menu = FlushableCollection.array(['Home', 'Docs']);
    const snapshot = serialize(menu);

    expect(snapshot).toEqual(['Home', 'Docs']);

    deserialize(menu, ['Home', 'Docs', 'GitHub']);
    expect(menu.size).toBe(3);
    expect(menu.at(2)).toBe('GitHub');
  });
});
