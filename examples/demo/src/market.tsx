import { core, collections, operators } from '@stillflow/engine';

const { Stillflow, State } = core;

interface Ticker {
  symbol: string;
  price: number;
  delta: number;
  volume: number;
}

const SYMBOLS = [
  'BTC-USD', 'ETH-USD', 'SOL-USD', 'AVAX-USD', 'LINK-USD',
  'DOT-USD', 'ATOM-USD', 'NEAR-USD', 'ARB-USD', 'OP-USD',
];

const initialTickers: Ticker[] = Array.from({ length: 200 }, (_, i) => {
  const base = SYMBOLS[i % SYMBOLS.length];
  const tier = Math.floor(i / SYMBOLS.length) + 1;
  return {
    symbol: `${base} #${String(tier).padStart(2, '0')}`,
    price: +(50 + Math.random() * 950).toFixed(2),
    delta: 0,
    volume: Math.floor(100 + Math.random() * 9000),
  };
});

const tickers = collections.Flushable.fenwick<Ticker>(200);
tickers.attach(initialTickers);

const state = new State<{ raw_commits: number, rendered_frames: number, streams: number, paused: boolean }>()

// 1. Создаём оркестратор Stillflow со стратегией батчинга по requestAnimationFrame

const app = new Stillflow(state, {
  strategy: flush => requestAnimationFrame(flush)
});


// 2. Компилируем декларативную схему проекции через operators.backref
const schema = {
  raw_commits: operators.backref('raw_commits'),
  rendered_frames: operators.backref('rendered_frames'),
  streams: operators.backref('streams'),
  paused: operators.backref('paused'),
};

const app_state = app.compile(schema);

let activeTimers: number[] = [];

const setStreamCount = (count: number) => {
  for (const id of activeTimers) clearInterval(id);
  activeTimers = [];

  app_state.streams = count;
  app.commit();

  for (let i = 0; i < count; i++) {
    // Разносим частоту тиков (8–20 мс), чтобы потоки били асинхронно
    const delay = 8 + (i % 13);
    const id = window.setInterval(() => {
      if (app_state.paused) return;
      mutateRandomTickers(3);
    }, delay);
    activeTimers.push(id);
  }
};

// Запускаем стартовые 5 потоков
setStreamCount(5);


const mutateRandomTickers = (count: number) => {
  for (let k = 0; k < count; k++) {
    const idx = Math.floor(Math.random() * 200);
    const prev = tickers.at(idx);
    const diff = +((Math.random() - 0.5) * 6).toFixed(2);
    const nextPrice = Math.max(1, +(prev.price + diff).toFixed(2));
    tickers.set(idx, {
      symbol: prev.symbol,
      price: nextPrice,
      delta: diff,
      volume: prev.volume + Math.floor(Math.random() * 25),
    });
  }
  app_state.raw_commits += 1;
  app.commit();
};

const togglePause = () => {
  app_state.paused = !app_state.paused;
  app_state.raw_commits += 1;
  app.commit();
};

const resetStats = () => {
  app_state.raw_commits = 0;
  app_state.rendered_frames = 0;
  app_state.raw_commits = 0;
  app.commit();
};

function on_stream_count_change(e: Event) {
  setStreamCount(Number((e.target as HTMLInputElement).value));
}

resetStats()

// 3. UI-проекция: читает актуальные поля app_state без отставания на тик
const update = $(
  <main style="font-family: system-ui, -apple-system, sans-serif; max-width: 860px; margin: 1.5rem auto; padding: 0 1rem; color: #111827;">
    <nav style="margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center;">
      <span style="font-size: 0.85rem; color: #6b7280;">@stillflow/engine • Schema & Batcher</span>
      <a href="./index.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
        ← Task & JSON State Inspector
      </a>
      <a href="./file-system.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
        File System →
      </a>
      <a href="./redactor.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
        WYSIWYG-redactor →
      </a>
    </nav>

    <h1 style="margin: 0 0 0.5rem;">Live Market Monitor (200 Tickers @ {app_state.streams} Async Streams)</h1>
    <p style="margin: 0 0 1rem; color: #4b5563; line-height: 1.5;">
      {app_state.streams} independent intervals mutate compiled schema fields (<code>operators.backref</code>) and call{' '}
      <code>app.commit()</code> (~{app_state.streams * 60} commits/sec). <code>Stillflow.Batcher</code> coalesces them into a single atomic DOM transaction per frame.
    </p>

    <div style="display: flex; flex-direction: column; gap: 0.75rem; padding: 0.85rem 1rem; background: #f3f4f6; border-radius: 8px; margin-bottom: 1rem;">
      <div style="display: flex; flex-wrap: wrap; gap: 0.75rem 1.25rem; align-items: center;">
        <div>
          Raw <code>commit()</code> calls: <b>{app_state.raw_commits}</b>
        </div>
        <div>
          Rendered frames: <b>{app_state.rendered_frames}</b>
        </div>
        <div>
          Coalescing ratio:{' '}
          <b>
            <if condition={app_state.rendered_frames > 0}>
              {(app_state.raw_commits / app_state.rendered_frames).toFixed(1)}
            </if>
            <else>
              1.0
            </else>
            x
          </b>
        </div>
      </div>

      <div style="display: flex; flex-wrap: wrap; gap: 0.65rem; align-items: center; justify-content: space-between; border-top: 1px solid #e5e7eb; padding-top: 0.75rem;">
        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; flex: 1 1 200px;">
          <span style="white-space: nowrap;">Async streams: <b>{String(app_state.streams)}</b></span>
          <input
            type="range"
            min="1"
            max="50"
            value={String(app_state.streams)}
            style="flex: 1; min-width: 100px;"
            sf: input={[on_stream_count_change, {}] as const}
          />
        </label>

        <div style="display: flex; flex-wrap: wrap; gap: 0.5rem;">
          <button
            sf: click={[togglePause, {}] as const}
            style="padding: 0.4rem 0.75rem; border-radius: 6px; border: 1px solid #d1d5db; background: #fff; cursor: pointer; font-weight: 500;"
          >
            <if condition={app_state.paused}>
              ▶ Resume
            </if>
            <else>
              ⏸ Pause
            </else>
          </button>
          <button
            sf: click={[() => mutateRandomTickers(150), {}] as const}
            style="padding: 0.4rem 0.75rem; border-radius: 6px; border: 1px solid #2563eb; background: #2563eb; color: #fff; cursor: pointer; font-weight: 500;"
          >
            ⚡ Burst 150
          </button>
          <button
            sf: click={[resetStats, {}] as const}
            style="padding: 0.4rem 0.75rem; border-radius: 6px; border: 1px solid #d1d5db; background: #fff; cursor: pointer;"
          >
            Reset
          </button>
        </div>
      </div>
    </div>

    <div style="max-height: 62vh; overflow-y: auto; border: 1px solid #e5e7eb; border-radius: 8px;">
      <table style="width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 0.92rem;">
        <thead style="position: sticky; top: 0; background: #f9fafb; border-bottom: 1px solid #e5e7eb;">
          <tr>
            <th style="text-align: left; padding: 0.6rem 0.85rem;">Ticker</th>
            <th style="text-align: right; padding: 0.6rem 0.85rem;">Price ($)</th>
            <th style="text-align: right; padding: 0.6rem 0.85rem;">Last Tick</th>
            <th style="text-align: right; padding: 0.6rem 0.85rem;">24h Volume</th>
          </tr>
        </thead>
        <tbody>
          <for select={tickers}>
            <tr style="border-bottom: 1px solid #f3f4f6;">
              <td style="padding: 0.45rem 0.85rem; font-weight: 600;">{$it.symbol}</td>
              <td style="padding: 0.45rem 0.85rem; text-align: right;">{$it.price.toFixed(2)}</td>
              <td style={`padding: 0.45rem 0.85rem; text-align: right; font-weight: 600; color: ${$it.delta >= 0 ? '#16a34a' : '#dc2626'};`}>
                <if condition={$it.delta >= 0}>
                  +{$it.delta.toFixed(2)}
                </if>
                <else>
                  {$it.delta.toFixed(2)}
                </else>
              </td>
              <td style="padding: 0.45rem 0.85rem; text-align: right; color: #6b7280;">
                {$it.volume.toLocaleString()}
              </td>
            </tr>
          </for>
        </tbody>
      </table>
    </div>
  </main>
)(document.body);

// Подписываем UI на завершение транзакции оркестратора
app.on(() => {
  app_state.rendered_frames += 1;
  update();
});

const intervals = [8, 11, 14, 19, 24]

// 4. Запускаем 5 параллельных потоков обновлений (~300 коммитов в секунду)
for (let stream = 0; stream < 5; stream++) {
  setInterval(() => {
    if (app_state.paused) return;
    mutateRandomTickers(4);
  }, intervals[stream]);
}
