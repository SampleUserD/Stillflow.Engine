/**
 * Базовый шаг трансформации: принимает входные данные и контекст,
 * возвращает преобразованный результат или null, если правило не применимо.
 */
export type Step<In, Out, Ctx = unknown> = (input: In, ctx: Ctx) => Out | null;

/**
 * Бинарный выбор (Alt): пробует шаг `a`; если он вернул null — передаёт управление шагу `b`.
 */
export const choice =
  <In, Out, Ctx = unknown>(
    a: Step<In, Out, Ctx>,
    b: Step<In, Out, Ctx>
  ): Step<In, Out, Ctx> =>
    (input, ctx) => {
      const res = a(input, ctx);
      return res !== null ? res : b(input, ctx);
    };

/**
 * Бинарная композиция (Pipe): передаёт ненулевой выход шага `a` на вход шага `b`.
 */
export const sequence =
  <A, B, C, Ctx = unknown>(
    a: Step<A, B, Ctx>,
    b: Step<B, C, Ctx>
  ): Step<A, C, Ctx> =>
    (input, ctx) => {
      const mid = a(input, ctx);
      return mid !== null ? b(mid, ctx) : null;
    };

/**
 * Итерация по массиву (Map + Flatten): применяет `step` к каждому элементу,
 * отбрасывает null и разворачивает вложенные массивы в плоский список.
 */
export const iterate =
  <In, Out, Ctx = unknown>(
    step: Step<In, Out | Out[], Ctx>
  ): Step<readonly In[], Out[], Ctx> =>
    (items, ctx) => {
      const out: Out[] = [];
      for (let i = 0; i < items.length; i++) {
        const res = step(items[i], ctx);
        if (res === null) continue;
        if (Array.isArray(res)) {
          for (let j = 0; j < res.length; j++) out.push(res[j]);
        } else {
          out.push(res);
        }
      }
      return out;
    };

/**
 * Свёртка массива слева направо (Reduce).
 */
export const fold =
  <Item, Acc, Ctx = unknown>(
    init: (ctx: Ctx) => Acc,
    step: (acc: Acc, item: Item, ctx: Ctx) => Acc
  ): Step<readonly Item[], Acc, Ctx> =>
    (items, ctx) => {
      let acc = init(ctx);
      for (let i = 0; i < items.length; i++) {
        acc = step(acc, items[i], ctx);
      }
      return acc;
    };

/**
 * Декларативная группировка соседних элементов массива
 * (используется для цепочек <if>/<elif>/<else> и склейки соседних TextNode).
 */
export const group_adjacent =
  <Item, Ctx = unknown>(spec: {
    starts: (item: Item) => boolean;
    continues: (chain: readonly Item[], next: Item) => boolean;
    build: (chain: Item[], ctx: Ctx) => Item;
  }): Step<readonly Item[], Item[], Ctx> =>
    (items, ctx) => {
      const out: Item[] = [];
      let chain: Item[] | null = null;

      const flush = () => {
        if (chain !== null) {
          out.push(spec.build(chain, ctx))
          chain = null
        }
      }

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (chain !== null && spec.continues(chain, item)) {
          chain.push(item);
        } else {
          flush();
          if (spec.starts(item)) {
            chain = [item];
          } else {
            out.push(item);
          }
        }
      }

      flush()

      return out
    }

/**
 * Типобезопасный фильтр-предикат: сужает тип входа, если предикат истинен, иначе возвращает null.
 */
export const guard =
  <In, Narrowed extends In, Ctx = unknown>(predicate: (input: In) => input is Narrowed): Step<In, Narrowed, Ctx> =>
    (input) =>
      predicate(input) ? input : null;

/**
 * Типобезопасный babel фильтр-предикат: сужает тип входа, если предикат истинен, иначе возвращает null.
 */
export const babel_guard =
  <In, Narrowed extends In, Ctx = unknown>(predicate: (input: In) => input is Narrowed): Step<In, Narrowed, Ctx> =>
    (input) =>
      predicate(input) ? (input as Narrowed) : null;
