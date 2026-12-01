import { describe, expect, it } from 'vitest';
import {
  choice,
  fold,
  group_adjacent,
  guard,
  iterate,
  sequence,
  Step,
} from '@/stillflow-compiler/combinators.js';

describe('Compiler Combinators', () => {
  it('choice и sequence корректно композируют шаги и сужают типы через guard', () => {
    type Token = { kind: 'num'; val: number } | { kind: 'str'; val: string };

    const numStep: Step<Token, number> = sequence(
      guard((t): t is Extract<Token, { kind: 'num' }> => t.kind === 'num'),
      (t) => t.val * 2
    );
    const strStep: Step<Token, number> = sequence(
      guard((t): t is Extract<Token, { kind: 'str' }> => t.kind === 'str'),
      (t) => t.val.length
    );

    const evalAll = iterate(choice(numStep, strStep));

    expect(evalAll([{ kind: 'num', val: 5 }, { kind: 'str', val: 'abc' }], {})).toEqual([10, 3]);
  });

  it('groupAdjacent собирает цепочки соседей и корректно закрывает их', () => {
    const groupIfs = group_adjacent<string, unknown>({
      starts: (x) => x === 'if',
      continues: (chain, next) => chain[chain.length - 1] !== 'else' && (next === 'elif' || next === 'else'),
      build: (chain) => `[${chain.join('->')}]`,
    });

    expect(groupIfs(['div', 'if', 'elif', 'else', 'else', 'span'], {})).toEqual([
      'div',
      '[if->elif->else]',
      'else',
      'span',
    ]);
  });

  it('fold сворачивает массив с аккумулятором', () => {
    const sum = fold<number, number, unknown>(
      () => 0,
      (acc, n) => acc + n
    );
    expect(sum([1, 2, 3, 4], {})).toBe(10);
  });
});
