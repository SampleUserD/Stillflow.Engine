import { collections, serializator } from '@stillflow/engine';

const { serialize, deserialize } = serializator;

interface Task {
  id: number;
  title: string;
  done: boolean;
}

// 1. Инициализируем коллекцию на базе дерева Фенвика
const tasks = collections.Flushable.fenwick<Task>(1024);
let nextId = 1;

tasks.attach([
  { id: nextId++, title: 'Compile JSX to flat ISA bytecode', done: true },
  { id: nextId++, title: 'Eliminate Virtual DOM diffing overhead', done: true },
  { id: nextId++, title: 'Edit JSON snapshot below & click Deserialize!', done: false },
]);

const state = new Map<string, any>([
  ['tasks', tasks],
  ['draft', ''],
  ['snapshot', ''],
  ['status', 'Ready'],
]);

// 2. Действия над состоянием
const addOne = () => {
  const text = String(state.get('draft') || '').trim() || `Task #${nextId}`;
  tasks.add({ id: nextId++, title: text, done: false });
  state.set('draft', '');
  state.set('status', `Added "${text}"`);
  update();
};

const addThousand = () => {
  const start = performance.now();
  const batch: Task[] = [];
  for (let i = 0; i < 1000; i++) {
    batch.push({ id: nextId++, title: `Benchmark Task #${nextId - 1}`, done: false });
  }
  tasks.attach(batch);
  update();
  const ms = (performance.now() - start).toFixed(2);
  state.set('status', `Appended 1,000 rows in ${ms} ms`);
  update();
};

const dropTask = (_: any, slot: number) => {
  tasks.drop(slot);
  state.set('status', `Dropped slot #${slot} in O(log n)`);
  update();
};

const clearAll = () => {
  tasks.clear();
  state.set('status', 'Cleared all tasks');
  update();
};

const exportJson = () => {
  const raw = serialize(state);
  state.set('snapshot', JSON.stringify(raw, null, 2));
  state.set('status', 'Exported state snapshot to JSON');
  update();
};

const importJson = () => {
  try {
    const parsed = JSON.parse(String(state.get('snapshot') || '{}'));
    deserialize(state, parsed);
    state.set('status', 'Restored UI from edited JSON snapshot!');
    update();
  } catch (err: any) {
    state.set('status', `JSON error: ${err?.message ?? 'Invalid JSON'}`);
    update();
  }
};

function on_input(e: Event) {
  state.set('snapshot', (e.target as HTMLTextAreaElement).value);
}

function on_draft(e: Event) {
  state.set('draft', (e.target as HTMLInputElement).value);
}

// 3. Декларативная проекция UI
const update = $(
  <main style="font-family: system-ui, -apple-system, sans-serif; max-width: 860px; margin: 1.5rem auto; padding: 0 1rem; color: #111827;">
    <nav style="margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center;">
      <span style="font-size: 0.85rem; color: #6b7280;">@stillflow/engine • State & Snapshot Inspector</span>
      <a href="./market.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
        Live Market Monitor (Batcher) →
      </a>
      <a href="./file-system.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
        File System →
      </a>
      <a href="./redactor.html" style="color: #2563eb; text-decoration: none; font-weight: 500;">
        WYSIWYG-redactor →
      </a>
    </nav>

    <h1 style="margin: 0 0 0.5rem;">Stillflow State & JSON Snapshot Inspector</h1>
    <p style="margin: 0 0 1rem; color: #4b5563; line-height: 1.5;">
      No Virtual DOM, no string keys. Add 1,000 rows, drop items by physical slot in <code>O(log n)</code>, or serialize the entire state to JSON, edit any title, and restore it live.
    </p>

    <div style="display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1rem;">
      <input
        type="text"
        placeholder="New task title..."
        value={state.get('draft')}
        sf: input={[on_draft, {}] as const}
        style="flex: 1; min-width: 200px; padding: 0.45rem 0.75rem; border: 1px solid #d1d5db; border-radius: 6px;"
      />
      <button
        sf: click={[addOne, {}] as const}
        style="padding: 0.45rem 0.9rem; border-radius: 6px; border: 1px solid #2563eb; background: #2563eb; color: #fff; cursor: pointer; font-weight: 500;"
      >
        + Add 1
      </button>
      <button
        sf: click={[addThousand, {}] as const}
        style="padding: 0.45rem 0.9rem; border-radius: 6px; border: 1px solid #111827; background: #111827; color: #fff; cursor: pointer; font-weight: 500;"
      >
        ⚡ + Add 1,000
      </button>
      <button
        sf: click={[clearAll, {}] as const}
        style="padding: 0.45rem 0.9rem; border-radius: 6px; border: 1px solid #d1d5db; background: #fff; cursor: pointer;"
      >
        Clear
      </button>
    </div>

    <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.6rem 0.85rem; background: #f3f4f6; border-radius: 6px; margin-bottom: 1rem; font-size: 0.9rem;">
      <span>Total items: <b>{tasks.size}</b></span>
      <span style="color: #2563eb; font-weight: 500;">{state.get('status')}</span>
    </div>

    <div style="max-height: 36vh; overflow-y: auto; border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 1.5rem;">
      <ul style="list-style: none; margin: 0; padding: 0;">
        <for select={tasks}>
          <li style="display: flex; justify-content: space-between; align-items: center; padding: 0.5rem 0.85rem; border-bottom: 1px solid #f3f4f6;">
            <span>
              <b style="color: #6b7280; margin-right: 0.5rem;">#{$it.id}</b>
              <span>{$it.title}</span>
            </span>
            <button
              sf: click={[dropTask, $index] as const}
              style="padding: 0.25rem 0.6rem; border-radius: 4px; border: 1px solid #fecaca; background: #fef2f2; color: #dc2626; cursor: pointer; font-size: 0.82rem;"
            >
              Drop
            </button>
          </li>
        </for>
      </ul>
    </div>

    <section style="border-top: 1px solid #e5e7eb; padding-top: 1rem;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
        <h2 style="margin: 0; font-size: 1.1rem;">Live JSON State Snapshot</h2>
        <div style="display: flex; gap: 0.5rem;">
          <button
            sf: click={[exportJson, {}] as const}
            style="padding: 0.4rem 0.8rem; border-radius: 6px; border: 1px solid #d1d5db; background: #fff; cursor: pointer; font-weight: 500;"
          >
            Serialize State
          </button>
          <button
            sf: click={[importJson, {}] as const}
            style="padding: 0.4rem 0.8rem; border-radius: 6px; border: 1px solid #16a34a; background: #16a34a; color: #fff; cursor: pointer; font-weight: 500;"
          >
            Deserialize State
          </button>
        </div>
      </div>
      <textarea
        rows={8}
        placeholder="Click 'Serialize State' to inspect raw state JSON, edit any string, and click 'Deserialize State'..."
        value={state.get('snapshot')}
        sf: input={[on_input, {}] as const}
        style="width: 100%; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85rem; padding: 0.75rem; border: 1px solid #d1d5db; border-radius: 6px;"
      />
    </section>
  </main>
)(document.body);
