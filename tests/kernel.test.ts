import { describe, it, expect, vi } from 'vitest';
import { Kernel } from '../src/stillflow/kernel/kernel';
import { Buffer } from '../src/stillflow/kernel/buffer';
import { AbstractState } from '../src/stillflow/abstracts/state';

type TestState = {
  count: number;
  label: string;
  flag?: boolean;
}

class MemoryState<T extends Record<string, any>> implements AbstractState<T> {
  private data: Partial<T>;

  constructor(initial: Partial<T> = {}) {
    this.data = { ...initial };
  }

  read<K extends keyof T>(path: K): T[K] {
    return this.data[path] as T[K];
  }

  write<K extends keyof T>(path: K, value: T[K]): void {
    this.data[path] = value;
  }

  remove<K extends keyof T>(path: K): void {
    delete this.data[path];
  }

  entries(): { [K in keyof T]: T[K]; } {
    return this.data as T
  }

  from_entries(entries: { [K in keyof T]: T[K]; }): void {
    this.data = entries
  }
}

describe('Kernel (Transactional State & WAL Buffers)', () => {
  it('должен буферизировать write() до вызова commit() и применять изменения атомарно', () => {
    const state = new MemoryState<TestState>({ count: 0, label: 'init' });
    const kernel = new Kernel<TestState>(state);

    kernel.write('count', 10);
    kernel.write('label', 'updated');

    // До commit() базовый state хранит старые значения
    expect(kernel.read('count')).toBe(0);
    expect(kernel.read('label')).toBe('init');

    kernel.commit();

    // После commit() все записи применены
    expect(kernel.read('count')).toBe(10);
    expect(kernel.read('label')).toBe('updated');
  });

  it('должен вызывать хуки before() и after() в строгом порядке относительно записи в state', () => {
    const order: string[] = [];
    const state = new MemoryState<TestState>({ count: 1, label: 'a' });
    const kernel = new Kernel<TestState>(state);

    kernel.before(() => {
      order.push(`before:${kernel.read('count')}`);
    });

    kernel.after(() => {
      order.push(`after:${kernel.read('count')}`);
    });

    kernel.write('count', 2);
    kernel.commit();

    expect(order).toEqual(['before:1', 'after:2']);
  });

  it('должен поддерживать подключение и отключение внешних Buffer через bind()', () => {
    const state = new MemoryState<TestState>({ count: 0, label: 'a' });
    const kernel = new Kernel<TestState>(state);
    const external_buffer = new Buffer<TestState>();

    const unbind = kernel.bind(external_buffer);

    external_buffer.write('count', 77);
    kernel.commit();
    expect(kernel.read('count')).toBe(77);

    // После вызова unbind() изменения из внешнего буфера больше не коммитятся ядром
    unbind();
    external_buffer.write('count', 99);
    kernel.commit();
    expect(kernel.read('count')).toBe(77);
  });

  it('должен удалять ключи из state через remove()', () => {
    const state = new MemoryState<TestState>({ count: 1, label: 'a', flag: true });
    const kernel = new Kernel<TestState>(state);

    expect(kernel.read('flag')).toBe(true);
    kernel.remove('flag');
    expect(kernel.read('flag')).toBeUndefined();
  });

  it('должен запрещать рекурсивный вызов commit() внутри хуков before/after', () => {
    const state = new MemoryState<TestState>({ count: 0, label: 'a' });
    const kernel = new Kernel<TestState>(state);

    kernel.before(() => {
      kernel.commit();
    });

    expect(() => kernel.commit()).toThrow('Can not "kernel.commit()" within commit');
  });

  it('должен корректно отписывать слушателей before() и after()', () => {
    const state = new MemoryState<TestState>({ count: 0, label: 'a' });
    const kernel = new Kernel<TestState>(state);
    const before_spy = vi.fn();
    const after_spy = vi.fn();

    const unsub_before = kernel.before(before_spy);
    const unsub_after = kernel.after(after_spy);

    kernel.commit();
    expect(before_spy).toHaveBeenCalledTimes(1);
    expect(after_spy).toHaveBeenCalledTimes(1);

    unsub_before();
    unsub_after();

    kernel.commit();
    expect(before_spy).toHaveBeenCalledTimes(1);
    expect(after_spy).toHaveBeenCalledTimes(1);
  });
});
