import { runtime, collections, serializator } from 'stillflow.engine';

const { $, $it, $index } = runtime;
const { serialize, deserialize } = serializator

type Task = {
  id: number;
  title: string;
  done: boolean;
};

const tasks = collections.Flushable.fenwick<Task>(16);
const state = new Map<string, any>([
  ['tasks', tasks],
  ['last_ms', 0],
  ['snapshot', ''],
]);

let next_id = 1;

const measure = (fn: () => void) => {
  const t0 = performance.now();
  fn();
  update();
  state.set('last_ms', +(performance.now() - t0).toFixed(2));
  update();
};

const add_one = () => measure(() => {
  tasks.add({ id: next_id, title: `Task #${next_id}`, done: false });
  next_id++;
});

const add_thousand = () => measure(() => {
  const batch: Task[] = [];
  for (let i = 0; i < 1000; i++) {
    batch.push({ id: next_id, title: `Benchmark item #${next_id}`, done: false });
    next_id++;
  }
  tasks.attach(batch);
});

const remove_task = (_: any, index: number) => measure(() => {
  tasks.drop(index);
});

const export_snapshot = () => {
  const dto = serialize(state);
  state.set('snapshot', JSON.stringify({ tasks: dto.tasks }, null, 2));
  update();
};

const import_snapshot = () => measure(() => {
  const raw = state.get('snapshot');
  if (!raw) return;
  const parsed = JSON.parse(raw);
  deserialize(state, parsed);
});

const set_snapshot = (e: any) => state.set('snapshot', e.target.value)

const update = $(
  <main style="font-family: system-ui; max-width: 720px; margin: 2rem auto; padding: 0 1rem;">
    <h1>Stillflow v1.0.0 Live Playground</h1>
    <p>Last render time: <b>{state.get('last_ms')} ms</b> | Total rows: <b>{tasks.size}</b></p>

    <div style="display: flex; gap: 8px; margin-bottom: 1rem;">
      <button sf: click={[add_one, null] as const}>+ Add 1</button>
      <button sf: click={[add_thousand, null] as const}>+ Add 1,000 (Fenwick)</button>
      <button sf: click={[export_snapshot, null] as const}>Serialize State</button>
      <button sf: click={[import_snapshot, null] as const}>Deserialize State</button>
    </div>

    <if condition={state.get('snapshot') !== ''}>
      <textarea
        rows={6}
        style="width: 100%; font-family: monospace; margin-bottom: 1rem;"
        value={state.get('snapshot')}
        sf: input={[set_snapshot, null] as const}
      />
    </if>

    <if condition={tasks.size === 0}>
      <p style="color: #666;">List is empty. Click "+ Add 1" or "+ Add 1,000".</p>
    </if>
    <else>
      <ul style="list-style: none; padding: 0;">
        <for select={tasks}>
          <li style="display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid #eee;">
            <span>{$it.title}</span>
            <button sf: click={[remove_task, $index] as const}>×</button>
          </li>
        </for>
      </ul>
    </else>
  </main>
)(document.body);
