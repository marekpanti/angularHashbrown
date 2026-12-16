import { Component, effect, input, output, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, pattern, required } from '@angular/forms/signals';
import { PRIORITIES, Todo, TodoDraft, todayIso } from '../core/todo.model';

function emptyDraft(date: string): TodoDraft {
  return { title: '', notes: '', date, time: '', priority: 'medium' };
}

@Component({
  selector: 'app-todo-form',
  imports: [FormRoot, FormField],
  template: `
    <form class="todo-form" [formRoot]="todoForm">
      <div class="row">
        <label class="grow">
          <span>Title</span>
          <input [formField]="todoForm.title" placeholder="What needs doing?" autocomplete="off" />
          @if (todoForm.title().touched() && todoForm.title().invalid()) {
            <small class="error">{{ todoForm.title().errors()[0].message }}</small>
          }
        </label>
      </div>
      <div class="row">
        <label>
          <span>Date</span>
          <input type="date" [formField]="todoForm.date" />
        </label>
        <label>
          <span>Time</span>
          <input type="time" [formField]="todoForm.time" />
        </label>
        <label>
          <span>Priority</span>
          <select [formField]="todoForm.priority">
            @for (p of priorities; track p) {
              <option [value]="p">{{ p }}</option>
            }
          </select>
        </label>
      </div>
      <label>
        <span>Notes</span>
        <textarea rows="2" [formField]="todoForm.notes" placeholder="Optional details"></textarea>
      </label>
      <div class="actions">
        @if (todo()) {
          <button type="button" class="ghost" (click)="cancelled.emit()">Cancel</button>
        }
        <button type="submit" class="primary" [disabled]="todoForm().invalid()">
          {{ todo() ? 'Save changes' : 'Add todo' }}
        </button>
      </div>
    </form>
  `,
})
export class TodoForm {
  /** Todo to edit; when absent the form creates a new todo. */
  readonly todo = input<Todo | null>(null);
  /** Pre-filled date for new todos (e.g. the day selected in the calendar). */
  readonly defaultDate = input<string>(todayIso());

  readonly saved = output<TodoDraft>();
  readonly cancelled = output<void>();

  protected readonly priorities = PRIORITIES;
  protected readonly model = signal<TodoDraft>(emptyDraft(todayIso()));

  protected readonly todoForm = form(
    this.model,
    (path) => {
      required(path.title, { message: 'Title is required' });
      maxLength(path.title, 120, { message: 'Keep it under 120 characters' });
      required(path.date, { message: 'Pick a date' });
      pattern(path.time, /^$|^([01]\d|2[0-3]):[0-5]\d$/);
    },
    {
      submission: {
        action: async () => {
          this.saved.emit({ ...this.model() });
          if (!this.todo()) this.reset();
          return undefined;
        },
      },
    },
  );

  constructor() {
    // Keep the form in sync with the todo being edited / the selected default date.
    effect(() => {
      const todo = this.todo();
      if (todo) {
        const { title, notes, date, time, priority } = todo;
        this.model.set({ title, notes, date, time, priority });
      } else {
        this.reset();
      }
    });
  }

  private reset(): void {
    this.model.set(emptyDraft(this.defaultDate()));
    this.todoForm().reset();
  }
}
