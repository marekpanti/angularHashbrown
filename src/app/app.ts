import { Component, inject, signal } from '@angular/core';
import { CalendarView } from './calendar/calendar-view';
import { ChatPanel } from './chat/chat-panel';
import { TodoEditor } from './core/todo-editor';
import { TodoStore } from './core/todo-store';
import { Todo, TodoDraft, todayIso } from './core/todo.model';
import { TimelineView } from './timeline/timeline-view';
import { TodoForm } from './todos/todo-form';
import { TodoList } from './todos/todo-list';

type View = 'list' | 'calendar' | 'timeline';

@Component({
  selector: 'app-root',
  imports: [TodoForm, TodoList, CalendarView, TimelineView, ChatPanel],
  template: `
    <header class="app-header">
      <h1>Todo<span>AI</span></h1>
      <nav class="segmented">
        @for (v of views; track v) {
          <button type="button" [class.active]="view() === v" (click)="view.set(v)">{{ v }}</button>
        }
      </nav>
      <div class="stats">
        <span>{{ store.openCount() }} open</span>
        <span>{{ store.doneCount() }} done</span>
        @if (store.doneCount()) {
          <button type="button" class="ghost small" (click)="store.clearCompleted()">Clear done</button>
        }
      </div>
    </header>

    <div class="layout">
      <main class="main">
        <section class="card">
          <h2 class="card-title">{{ editing() ? 'Edit todo' : 'New todo' }}</h2>
          <app-todo-form
            [todo]="editing()"
            [defaultDate]="selectedDate()"
            (saved)="save($event)"
            (cancelled)="editing.set(null)"
          />
        </section>

        <section class="card">
          @switch (view()) {
            @case ('list') {
              <app-todo-list [todos]="store.todos()" (toggled)="store.toggle($event)" (edited)="edit($event)" (removed)="remove($event)" />
            }
            @case ('calendar') {
              <app-calendar-view
                [todos]="store.todos()"
                [(selectedDate)]="selectedDate"
                (toggled)="store.toggle($event)"
                (edited)="edit($event)"
                (removed)="remove($event)"
              />
            }
            @case ('timeline') {
              <app-timeline-view [todos]="store.todos()" (toggled)="store.toggle($event)" (edited)="edit($event)" (removed)="remove($event)" />
            }
          }
        </section>
      </main>

      <app-chat-panel />
    </div>
  `,
})
export class App {
  protected readonly store = inject(TodoStore);
  protected readonly views: View[] = ['list', 'calendar', 'timeline'];
  protected readonly view = signal<View>('list');
  private readonly editor = inject(TodoEditor);
  protected readonly editing = this.editor.editing;
  protected readonly selectedDate = signal(todayIso());

  protected save(draft: TodoDraft): void {
    const editing = this.editing();
    if (editing) {
      this.store.update(editing.id, draft);
      this.editing.set(null);
    } else {
      this.store.add(draft);
    }
  }

  protected edit(todo: Todo): void {
    this.editor.edit(todo);
  }

  protected remove(id: string): void {
    if (this.editing()?.id === id) this.editing.set(null);
    this.store.remove(id);
  }
}
