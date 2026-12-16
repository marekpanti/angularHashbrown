import { Component, computed, input, model, output, signal } from '@angular/core';
import { Todo, fromIsoDate, toIsoDate, todayIso } from '../core/todo.model';
import { TodoItem } from '../todos/todo-item';

interface DayCell {
  iso: string;
  day: number;
  inMonth: boolean;
  todos: Todo[];
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

@Component({
  selector: 'app-calendar-view',
  imports: [TodoItem],
  template: `
    <div class="cal-header">
      <button type="button" class="icon" (click)="shiftMonth(-1)" aria-label="Previous month">‹</button>
      <h2>{{ monthLabel() }}</h2>
      <button type="button" class="icon" (click)="shiftMonth(1)" aria-label="Next month">›</button>
      <button type="button" class="ghost small" (click)="goToday()">Today</button>
    </div>

    <div class="cal-grid">
      @for (w of weekdays; track w) {
        <div class="cal-weekday">{{ w }}</div>
      }
      @for (cell of cells(); track cell.iso) {
        <button
          type="button"
          class="cal-cell"
          [class.out]="!cell.inMonth"
          [class.today]="cell.iso === today"
          [class.selected]="cell.iso === selectedDate()"
          (click)="selectedDate.set(cell.iso)"
        >
          <span class="cal-day">{{ cell.day }}</span>
          @for (t of cell.todos.slice(0, 3); track t.id) {
            <span class="cal-chip" [class.done]="t.done" [attr.data-priority]="t.priority">{{ t.title }}</span>
          }
          @if (cell.todos.length > 3) {
            <span class="cal-more">+{{ cell.todos.length - 3 }} more</span>
          }
        </button>
      }
    </div>

    <section class="cal-day-detail">
      <h3>{{ selectedLabel() }}</h3>
      @for (todo of selectedTodos(); track todo.id) {
        <app-todo-item
          [todo]="todo"
          [showDate]="false"
          (toggled)="toggled.emit($event)"
          (edited)="edited.emit($event)"
          (removed)="removed.emit($event)"
        />
      } @empty {
        <p class="empty">No todos on this day.</p>
      }
    </section>
  `,
})
export class CalendarView {
  readonly todos = input.required<Todo[]>();
  /** Two-way bindable selected day (YYYY-MM-DD). */
  readonly selectedDate = model(todayIso());

  readonly toggled = output<string>();
  readonly edited = output<Todo>();
  readonly removed = output<string>();

  protected readonly weekdays = WEEKDAYS;
  protected readonly today = todayIso();

  /** First day of the displayed month. */
  private readonly cursor = signal(startOfMonth(new Date()));

  protected readonly monthLabel = computed(() =>
    this.cursor().toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
  );

  protected readonly cells = computed<DayCell[]>(() => {
    const first = this.cursor();
    const byDate = groupByDate(this.todos());
    const offset = (first.getDay() + 6) % 7; // Monday-first
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const iso = toIsoDate(d);
      return { iso, day: d.getDate(), inMonth: d.getMonth() === first.getMonth(), todos: byDate.get(iso) ?? [] };
    });
  });

  protected readonly selectedTodos = computed(() => this.todos().filter((t) => t.date === this.selectedDate()));
  protected readonly selectedLabel = computed(() =>
    fromIsoDate(this.selectedDate()).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }),
  );

  protected shiftMonth(delta: number): void {
    this.cursor.update((d) => new Date(d.getFullYear(), d.getMonth() + delta, 1));
  }

  protected goToday(): void {
    this.cursor.set(startOfMonth(new Date()));
    this.selectedDate.set(todayIso());
  }
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function groupByDate(todos: Todo[]): Map<string, Todo[]> {
  const map = new Map<string, Todo[]>();
  for (const t of todos) map.set(t.date, [...(map.get(t.date) ?? []), t]);
  return map;
}
