import { Injectable, computed, effect, signal } from '@angular/core';
import {
  PRIORITIES,
  Priority,
  Todo,
  TodoDraft,
  TodoPatch,
  compareTodos,
  isValidIsoDate,
  isValidTime,
  todayIso,
} from './todo.model';

const STORAGE_KEY = 'todo-ai.todos.v1';

/**
 * Single source of truth for todos. Used by the UI and by the AI tools,
 * so anything the chat does is immediately reflected in list, calendar and timeline.
 */
@Injectable({ providedIn: 'root' })
export class TodoStore {
  private readonly state = signal<Todo[]>(load());

  readonly todos = computed(() => [...this.state()].sort(compareTodos));
  readonly openCount = computed(() => this.state().filter((t) => !t.done).length);
  readonly doneCount = computed(() => this.state().filter((t) => t.done).length);

  /** Todos grouped by ISO date. */
  readonly byDate = computed(() => {
    const map = new Map<string, Todo[]>();
    for (const todo of this.todos()) {
      const list = map.get(todo.date) ?? [];
      list.push(todo);
      map.set(todo.date, list);
    }
    return map;
  });

  constructor() {
    effect(() => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state()));
    });
  }

  get(id: string): Todo | undefined {
    return this.state().find((t) => t.id === id);
  }

  add(draft: TodoDraft): Todo {
    const todo: Todo = {
      ...sanitizeDraft(draft),
      id: newId(this.state()),
      done: false,
      createdAt: Date.now(),
    };
    this.state.update((list) => [...list, todo]);
    return todo;
  }

  update(id: string, patch: TodoPatch): Todo | undefined {
    let updated: Todo | undefined;
    this.state.update((list) =>
      list.map((t) => {
        if (t.id !== id) return t;
        updated = { ...t, ...sanitizePatch(patch) };
        return updated;
      }),
    );
    return updated;
  }

  toggle(id: string): void {
    this.state.update((list) => list.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  }

  remove(id: string): boolean {
    const before = this.state().length;
    this.state.update((list) => list.filter((t) => t.id !== id));
    return this.state().length < before;
  }

  clearCompleted(): void {
    this.state.update((list) => list.filter((t) => !t.done));
  }
}

function load(): Todo[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Todo[];
  } catch {
    /* ignore corrupted storage */
  }
  return seed();
}

function seed(): Todo[] {
  const today = todayIso();
  const now = Date.now();
  return [
    {
      id: 't1',
      title: 'Try the AI assistant',
      notes: 'Ask it to plan your week or tidy up this list.',
      date: today,
      time: '09:00',
      priority: 'high',
      done: false,
      createdAt: now,
    },
    {
      id: 't2',
      title: 'Check the calendar and timeline views',
      notes: '',
      date: today,
      time: '',
      priority: 'medium',
      done: false,
      createdAt: now + 1,
    },
  ];
}

/** Short ids keep things easy for small on-device models to reference. */
function newId(existing: Todo[]): string {
  const used = new Set(existing.map((t) => t.id));
  let n = existing.length + 1;
  while (used.has(`t${n}`)) n++;
  return `t${n}`;
}

function normalizePriority(value: string | undefined): Priority {
  const v = (value ?? '').toLowerCase() as Priority;
  return PRIORITIES.includes(v) ? v : 'medium';
}

function sanitizeDraft(draft: TodoDraft): TodoDraft {
  return {
    title: draft.title.trim() || 'Untitled',
    notes: (draft.notes ?? '').trim(),
    date: isValidIsoDate(draft.date) ? draft.date : todayIso(),
    time: isValidTime(draft.time ?? '') ? draft.time : '',
    priority: normalizePriority(draft.priority),
  };
}

function sanitizePatch(patch: TodoPatch): TodoPatch {
  const out: TodoPatch = {};
  if (patch.title !== undefined && patch.title.trim()) out.title = patch.title.trim();
  if (patch.notes !== undefined) out.notes = patch.notes.trim();
  if (patch.date !== undefined && isValidIsoDate(patch.date)) out.date = patch.date;
  if (patch.time !== undefined && (patch.time === '' || isValidTime(patch.time))) out.time = patch.time;
  if (patch.priority !== undefined) out.priority = normalizePriority(patch.priority);
  if (patch.done !== undefined) out.done = patch.done;
  return out;
}
