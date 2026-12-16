import { Component, computed, input, output, signal } from '@angular/core';
import { Todo, fromIsoDate, todayIso } from '../core/todo.model';
import { TodoItem } from '../todos/todo-item';

interface TimelineGroup {
  iso: string;
  label: string;
  relative: string;
  kind: 'past' | 'today' | 'future';
  todos: Todo[];
}

@Component({
  selector: 'app-timeline-view',
  imports: [TodoItem],
  template: `
    <div class="list-toolbar">
      <label class="toggle">
        <input type="checkbox" [checked]="hideDone()" (change)="hideDone.set(!hideDone())" />
        Hide completed
      </label>
    </div>
    <ol class="timeline">
      @for (group of groups(); track group.iso) {
        <li class="tl-group" [class]="'tl-' + group.kind">
          <div class="tl-marker"></div>
          <header class="tl-date">
            <strong>{{ group.label }}</strong>
            <span class="muted">{{ group.relative }}</span>
          </header>
          @for (todo of group.todos; track todo.id) {
            <app-todo-item
              [todo]="todo"
              [showDate]="false"
              (toggled)="toggled.emit($event)"
              (edited)="edited.emit($event)"
              (removed)="removed.emit($event)"
            />
          }
        </li>
      } @empty {
        <p class="empty">Your timeline is empty.</p>
      }
    </ol>
  `,
})
export class TimelineView {
  readonly todos = input.required<Todo[]>();

  readonly toggled = output<string>();
  readonly edited = output<Todo>();
  readonly removed = output<string>();

  protected readonly hideDone = signal(false);

  protected readonly groups = computed<TimelineGroup[]>(() => {
    const today = todayIso();
    const todayMs = fromIsoDate(today).getTime();
    const map = new Map<string, Todo[]>();
    for (const t of this.todos()) {
      if (this.hideDone() && t.done) continue;
      map.set(t.date, [...(map.get(t.date) ?? []), t]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([iso, todos]) => {
        const days = Math.round((fromIsoDate(iso).getTime() - todayMs) / 86_400_000);
        return {
          iso,
          todos,
          label: fromIsoDate(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }),
          relative: relativeLabel(days),
          kind: days < 0 ? 'past' : days === 0 ? 'today' : 'future',
        };
      });
  });
}

function relativeLabel(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}
