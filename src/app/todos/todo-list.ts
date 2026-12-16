import { Component, computed, input, output, signal } from '@angular/core';
import { Todo } from '../core/todo.model';
import { TodoItem } from './todo-item';

type Filter = 'all' | 'open' | 'done';

@Component({
  selector: 'app-todo-list',
  imports: [TodoItem],
  template: `
    <div class="list-toolbar">
      <div class="segmented">
        @for (f of filters; track f) {
          <button type="button" [class.active]="filter() === f" (click)="filter.set(f)">{{ f }}</button>
        }
      </div>
      <span class="muted">{{ visible().length }} shown</span>
    </div>
    @for (todo of visible(); track todo.id) {
      <app-todo-item
        [todo]="todo"
        (toggled)="toggled.emit($event)"
        (edited)="edited.emit($event)"
        (removed)="removed.emit($event)"
      />
    } @empty {
      <p class="empty">Nothing here. Add a todo or ask the assistant to plan something.</p>
    }
  `,
})
export class TodoList {
  readonly todos = input.required<Todo[]>();

  readonly toggled = output<string>();
  readonly edited = output<Todo>();
  readonly removed = output<string>();

  protected readonly filters: Filter[] = ['all', 'open', 'done'];
  protected readonly filter = signal<Filter>('all');

  protected readonly visible = computed(() => {
    const f = this.filter();
    return this.todos().filter((t) => f === 'all' || (f === 'done' ? t.done : !t.done));
  });
}
