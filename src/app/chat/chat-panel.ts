import { Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { FormField, FormRoot, form, required } from '@angular/forms/signals';
import { TodoAssistant } from '../core/todo-assistant';
import { TodoEditor } from '../core/todo-editor';
import { TodoStore } from '../core/todo-store';
import { TodoItem } from '../todos/todo-item';

const SUGGESTIONS = [
  'Show me my todos for today',
  'Plan my week to prepare for a job interview on Friday',
  'Add "buy groceries" tomorrow at 18:00, high priority',
  'Move all of today’s open todos to tomorrow',
  'Mark t1 as done and delete completed todos',
];

@Component({
  selector: 'app-chat-panel',
  imports: [FormRoot, FormField, TodoItem],
  host: { class: 'chat-panel' },
  template: `
    <header class="chat-header">
      <div>
        <h2>Assistant</h2>
        <span class="ai-status" [attr.data-mode]="ai.mode()">
          @switch (ai.mode()) {
            @case ('checking') { Checking for on-device model… }
            @case ('tools') { {{ ai.backendLabel() }} · native tools }
            @case ('structured') { {{ ai.backendLabel() }} · structured actions }
            @case ('unavailable') { No on-device model }
          }
        </span>
        @if (ai.backend() === 'ollama' && ai.ollamaModels().length > 1) {
          <select
            class="model-select"
            aria-label="Ollama model"
            [value]="ai.ollamaModel()"
            [disabled]="assistant.isLoading()"
            (change)="ai.ollamaModel.set($any($event.target).value)"
          >
            @for (m of ai.ollamaModels(); track m) {
              <option [value]="m">{{ m }}</option>
            }
          </select>
        }
      </div>
      <button type="button" class="ghost small" (click)="assistant.clear()" [disabled]="!assistant.lines().length">
        Clear
      </button>
    </header>

    @if (ai.mode() === 'unavailable') {
      <div class="notice">
        <strong>No in-browser model is available here.</strong>
        <p>Any of these will enable the assistant:</p>
        <ul>
          <li>
            <b>Firefox / Safari:</b> enable WebGPU (Firefox: <code>about:config</code> →
            <code>dom.webgpu.enabled</code> = true), then reload.
          </li>
          <li>
            <b>Chrome:</b> <code>chrome://flags/#prompt-api-for-gemini-nano</code> → Enabled and
            <code>chrome://flags/#optimization-guide-on-device-model</code> → Enabled BypassPerfRequirement.
          </li>
          <li><b>Edge:</b> <code>edge://flags</code> → “Prompt API for Phi mini” → Enabled.</li>
        </ul>
        @if (ai.reason()) {
          <small class="muted">{{ ai.reason() }}</small>
        }
        <button type="button" class="ghost small" (click)="ai.detect()">Check again</button>
      </div>
    }

    @if (ai.backend() === 'webllm' && webllm.state() !== 'ready') {
      <div class="notice">
        @switch (webllm.state()) {
          @case ('idle') {
            <strong>Run the assistant on your GPU</strong>
            <p>
              This browser has no built-in model, so the app can download an open model
              (<code>{{ webllm.modelId() }}</code>, about 1 GB) and run it locally with WebLLM.
              It is cached after the first download and nothing leaves your device.
            </p>
            <button type="button" class="primary small" (click)="webllm.load()">Download local model (~1 GB)</button>
          }
          @case ('loading') {
            <strong>Loading local model… {{ webllm.progress() }}%</strong>
            <div class="progress flush"><div [style.width.%]="webllm.progress()"></div></div>
            <small class="muted">{{ webllm.progressText() }}</small>
          }
          @case ('error') {
            <strong>Couldn’t load the local model.</strong>
            <p class="muted">{{ webllm.error() }}</p>
            <button type="button" class="ghost small" (click)="webllm.load()">Try again</button>
          }
        }
      </div>
    }

    @if (ai.needsBuiltInDownload()) {
      <div class="notice">
        @if (ai.availability() === 'downloading') {
          <strong>Chrome is downloading the on-device model…</strong>
          @if (ai.downloadProgress() !== null) {
            <div class="progress flush"><div [style.width.%]="ai.downloadProgress()"></div></div>
            <small class="muted">{{ ai.downloadProgress() }}% · status is re-checked every 5 s</small>
          } @else {
            <p>Click below to attach to the download and see its progress.</p>
          }
        } @else {
          <strong>The on-device model needs to be downloaded first.</strong>
          <p>It is about 4 GB, runs fully in your browser, and nothing is sent to a server.</p>
        }
        <div class="notice-actions">
          <button type="button" class="primary small" (click)="ai.downloadBuiltInModel()">
            {{ ai.availability() === 'downloading' ? 'Show progress' : 'Download model' }}
          </button>
          <button type="button" class="ghost small" (click)="ai.refreshAvailability()">Re-check</button>
        </div>
        @if (ai.downloadError()) {
          <p class="error-text">{{ ai.downloadError() }}</p>
        }
        <details>
          <summary>Download stuck?</summary>
          <ul>
            <li>Open <code>chrome://on-device-internals</code> → “Model Status” shows the real state and any error.</li>
            <li>Chrome needs ≥ 22 GB free disk space on the profile’s drive, and either a GPU with more than 4 GB VRAM
              or 16 GB RAM and 4+ CPU cores. It pauses on metered connections.</li>
            <li><code>chrome://components</code> → “Optimization Guide On Device Model” → “Check for update” kicks the download.</li>
            <li>With Ollama running, <code>npm run server</code> skips the browser model entirely.</li>
          </ul>
        </details>
      </div>
    }

    <div class="messages" #scroller>
      @for (line of assistant.lines(); track line.id) {
        <div class="msg" [class]="'msg-' + line.role">
          @if (line.text) {
            <div class="bubble">{{ line.text }}</div>
          }
          @if (line.todoIds.length) {
            <div class="chat-todos">
              @for (id of line.todoIds; track id) {
                @if (store.get(id); as todo) {
                  <app-todo-item
                    [todo]="todo"
                    (toggled)="store.toggle($event)"
                    (edited)="editor.edit($event)"
                    (removed)="remove($event)"
                  />
                }
              }
            </div>
          }
          @for (a of line.activity; track $index) {
            <div class="activity">{{ a }}</div>
          }
        </div>
      } @empty {
        <div class="suggestions">
          <p class="muted">Ask me to create, edit or delete todos. Try:</p>
          @for (s of suggestions; track s) {
            <button type="button" class="chip" [disabled]="!ai.ready()" (click)="send(s)">{{ s }}</button>
          }
        </div>
      }
      @if (assistant.isLoading()) {
        <div class="msg msg-assistant"><div class="bubble typing"><span></span><span></span><span></span></div></div>
      }
      @if (assistant.error(); as error) {
        <div class="msg msg-error"><div class="bubble">{{ error }}</div></div>
      }
    </div>

    <form class="composer" [formRoot]="promptForm">
      <textarea
        rows="2"
        [formField]="promptForm.text"
        placeholder="e.g. Create a 3-day plan to clean the garage"
        (keydown.enter)="onEnter($event)"
      ></textarea>
      @if (assistant.isLoading()) {
        <button type="button" class="ghost" (click)="assistant.stop()">Stop</button>
      } @else {
        <button type="submit" class="primary" [disabled]="!ai.ready() || promptForm().invalid()">Send</button>
      }
    </form>
  `,
})
export class ChatPanel {
  protected readonly assistant = inject(TodoAssistant);
  protected readonly ai = this.assistant.ai;
  protected readonly webllm = this.ai.webllm;
  protected readonly store = inject(TodoStore);
  protected readonly editor = inject(TodoEditor);
  protected readonly suggestions = SUGGESTIONS;

  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');

  protected readonly prompt = signal({ text: '' });
  protected readonly promptForm = form(
    this.prompt,
    (path) => required(path.text),
    {
      submission: {
        action: async () => {
          this.send(this.prompt().text);
          return undefined;
        },
      },
    },
  );

  constructor() {
    // Keep the newest message in view.
    effect(() => {
      this.assistant.lines();
      this.assistant.isLoading();
      const el = this.scroller().nativeElement;
      queueMicrotask(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }));
    });
  }

  protected send(text: string): void {
    const trimmed = text.trim();
    if (!trimmed || !this.ai.ready() || this.assistant.isLoading()) return;
    this.assistant.send(trimmed);
    this.prompt.set({ text: '' });
    this.promptForm().reset();
  }

  protected remove(id: string): void {
    if (this.editor.editing()?.id === id) this.editor.close();
    this.store.remove(id);
  }

  protected onEnter(event: Event): void {
    if ((event as KeyboardEvent).shiftKey) return;
    event.preventDefault();
    this.send(this.prompt().text);
  }
}
