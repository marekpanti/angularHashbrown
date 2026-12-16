import { Injectable, inject } from '@angular/core';
import { Priority, Todo, TodoPatch, isValidIsoDate, toIsoDate, todayIso } from './todo.model';
import { TodoStore } from './todo-store';

/** Flat shapes are much easier for small on-device models to fill in than optional/nested ones. */
export interface NewTodoInput {
  title: string;
  date: string;
  time: string;
  priority: Priority;
  notes: string;
}

export interface UpdateTodoInput {
  id: string;
  title: string;
  date: string;
  time: string;
  priority: Priority | 'unchanged';
  notes: string;
  status: 'open' | 'done' | 'unchanged';
}

export interface TodoAction extends Omit<UpdateTodoInput, 'id'> {
  type: 'create' | 'update' | 'delete' | 'show';
  id: string;
}

/** Executes AI-requested changes against the store and returns human-readable results. */
@Injectable({ providedIn: 'root' })
export class TodoActions {
  private readonly store = inject(TodoStore);

  createTodos(items: readonly NewTodoInput[]): string[] {
    return items.map((item) => {
      const todo = this.store.add({
        title: item.title,
        date: item.date || todayIso(),
        time: item.time === 'none' ? '' : item.time,
        priority: item.priority,
        notes: item.notes,
      });
      return `Created ${todo.id} “${todo.title}” (${todo.date}${todo.time ? ' ' + todo.time : ''})`;
    });
  }

  updateTodo(input: UpdateTodoInput): string {
    const existing = this.store.get(input.id);
    if (!existing) return `No todo with id ${input.id}`;
    const patch: TodoPatch = {};
    if (input.title) patch.title = input.title;
    if (input.notes) patch.notes = input.notes;
    if (input.date) patch.date = input.date;
    if (input.time) patch.time = input.time === 'none' ? '' : input.time;
    if (input.priority && input.priority !== 'unchanged') patch.priority = input.priority;
    if (input.status === 'done') patch.done = true;
    if (input.status === 'open') patch.done = false;
    const updated = this.store.update(input.id, patch);
    return `Updated ${input.id} “${updated?.title ?? existing.title}”`;
  }

  deleteTodos(ids: readonly string[]): string[] {
    return ids.map((id) => {
      const title = this.store.get(id)?.title;
      return this.store.remove(id) ? `Deleted ${id} “${title}”` : `No todo with id ${id}`;
    });
  }

  /**
   * Finds todos to display in the chat. `date` accepts YYYY-MM-DD, "today", "tomorrow",
   * "yesterday", or "" / "all" for every date.
   */
  findTodos(date: string, status: 'open' | 'done' | 'all'): Todo[] {
    const day = resolveDate(date);
    return this.store
      .todos()
      .filter((t) => (day ? t.date === day : true))
      .filter((t) => status === 'all' || (status === 'done' ? t.done : !t.done));
  }

  apply(action: TodoAction): string[] {
    switch (action.type) {
      case 'show':
        return [];
      case 'create':
        return this.createTodos([
          {
            title: action.title,
            date: action.date,
            time: action.time,
            priority: action.priority === 'unchanged' ? 'medium' : action.priority,
            notes: action.notes,
          },
        ]);
      case 'update':
        return [this.updateTodo(action)];
      case 'delete':
        return this.deleteTodos([action.id]);
      default:
        return [];
    }
  }
}

function resolveDate(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (!v || v === 'all') return null;
  const offsets: Record<string, number> = { today: 0, tomorrow: 1, yesterday: -1 };
  if (v in offsets) {
    const d = new Date();
    d.setDate(d.getDate() + offsets[v]);
    return toIsoDate(d);
  }
  return isValidIsoDate(v) ? v : null;
}
