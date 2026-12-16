import { Injectable, signal } from '@angular/core';
import { Todo } from './todo.model';

/** Which todo is open in the edit form; shared so todo cards anywhere (lists, chat) can start editing. */
@Injectable({ providedIn: 'root' })
export class TodoEditor {
  readonly editing = signal<Todo | null>(null);

  edit(todo: Todo): void {
    this.editing.set(todo);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  close(): void {
    this.editing.set(null);
  }
}
