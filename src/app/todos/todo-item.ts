import { Component, computed, input, output } from '@angular/core';
import { Todo, fromIsoDate, todayIso } from '../core/todo.model';

@Component({
  selector: 'app-todo-item',
  host: {
    class: 'todo-item',
    '[class.done]': 'todo().done',
    '[class.overdue]': 'overdue()',
    '[attr.data-priority]': 'todo().priority',
  },
  template: `
    <input
      type="checkbox"
      class="check"
      [checked]="todo().done"
      (change)="toggled.emit(todo().id)"
      [attr.aria-label]="'Mark ' + todo().title + ' as done'"
    />
    <div class="body">
      <div class="title">{{ todo().title }}</div>
      <div class="meta">
        <span class="badge prio">{{ todo().priority }}</span>
        @if (showDate()) {
          <span>{{ dateLabel() }}</span>
        }
        @if (todo().time) {
          <span>{{ todo().time }}</span>
        }
        <span class="id">#{{ todo().id }}</span>
      </div>
      @if (todo().notes) {
        <div class="notes">{{ todo().notes }}</div>
      }
    </div>
    <div class="item-actions">
      <button type="button" class="icon" title="Edit" (click)="edited.emit(todo())">✎</button>
      <button type="button" class="icon danger" title="Delete" (click)="removed.emit(todo().id)">✕</button>
    </div>
  `,
})
export class TodoItem {
  readonly todo = input.required<Todo>();
  readonly showDate = input(true);

  readonly toggled = output<string>();
  readonly edited = output<Todo>();
  readonly removed = output<string>();

  protected readonly overdue = computed(() => !this.todo().done && this.todo().date < todayIso());
  protected readonly dateLabel = computed(() =>
    fromIsoDate(this.todo().date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
  );
}
