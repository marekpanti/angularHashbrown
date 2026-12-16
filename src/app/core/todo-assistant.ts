import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { chatResource, createTool, structuredChatResource } from '@hashbrownai/angular';
import {
  Transport,
  TransportError,
  createHttpTransport,
  experimental_chrome,
  experimental_chrome_tools,
  experimental_edge,
  experimental_webllm,
  s,
} from '@hashbrownai/core';
import { LocalAi, LocalAiBackend } from './local-ai';
import { TodoAction, TodoActions } from './todo-actions';
import { TodoStore } from './todo-store';
import { fromIsoDate, todayIso } from './todo.model';

export interface ChatLine {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  activity: string[];
  /** Todos the assistant chose to display; rendered as live todo cards in the chat. */
  todoIds: string[];
}

/** What the `showTodos` tool returns: compact data for the model, ids for the chat UI. */
interface ShowTodosResult {
  count: number;
  todos: { id: string; title: string; date: string; time: string; priority: string; done: boolean }[];
}

interface AppliedResult {
  activity: string[];
  todoIds: string[];
}

const priorityEnum = s.enumeration('Priority', ['low', 'medium', 'high']);
const dateString = s.string('Date as YYYY-MM-DD');
const timeString = s.string('Time as 24h HH:mm, or "none" when there is no specific time');

const newTodoSchema = s.object('A todo to create', {
  title: s.string('Short, actionable title'),
  date: dateString,
  time: timeString,
  priority: priorityEnum,
  notes: s.string('Optional extra details, or empty string'),
});

const updateFields = {
  title: s.string('New title, or empty string to keep it'),
  date: s.string('New date as YYYY-MM-DD, or empty string to keep it'),
  time: s.string('New time as HH:mm, "none" to remove the time, or empty string to keep it'),
  priority: s.enumeration('New priority', ['low', 'medium', 'high', 'unchanged']),
  notes: s.string('New notes, or empty string to keep them'),
  status: s.enumeration('Mark as done, reopen, or leave as is', ['open', 'done', 'unchanged']),
};

/** Used when the browser model has no native tool calling: it answers with JSON actions instead. */
const structuredResponseSchema = s.object('Assistant response', {
  reply: s.string('A short, friendly message to the user describing what you did'),
  actions: s.array(
    'Actions to perform, in order. Empty array when nothing should change or be shown.',
    s.object('One action', {
      type: s.enumeration('Kind of action', ['create', 'update', 'delete', 'show']),
      id: s.string('Id of the todo to update or delete; empty string for create and show'),
      ...updateFields,
    }),
  ),
});

@Injectable({ providedIn: 'root' })
export class TodoAssistant {
  private readonly store = inject(TodoStore);
  private readonly actions = inject(TodoActions);
  readonly ai = inject(LocalAi);

  private readonly system = computed(() => buildSystemPrompt(this.store.todos()));

  private readonly tools = [
    createTool({
      name: 'createTodo',
      description:
        'Create one todo. Call it several times to add several tasks, e.g. when generating a plan made of multiple steps.',
      schema: newTodoSchema,
      handler: async (todo) => this.actions.createTodos([todo]),
    }),
    createTool({
      name: 'updateTodo',
      description: 'Edit an existing todo by id: rename, reschedule, change priority or notes, mark done or reopen.',
      schema: s.object('Arguments', { id: s.string('Id of the todo, e.g. t3'), ...updateFields }),
      handler: async (input) => this.actions.updateTodo(input),
    }),
    createTool({
      name: 'deleteTodo',
      description: 'Delete one todo by id. Call it once per todo to delete several.',
      schema: s.object('Arguments', { id: s.string('Id of the todo, e.g. t3') }),
      handler: async ({ id }) => this.actions.deleteTodos([id]),
    }),
    createTool({
      name: 'showTodos',
      description:
        'Show todos to the user as interactive cards in the chat. Use it whenever the user asks to list, show or see todos.',
      schema: s.object('Arguments', {
        date: s.string('Day as YYYY-MM-DD, or "today" / "tomorrow", or empty string for all days'),
        status: s.enumeration('Which todos to include', ['open', 'done', 'all']),
      }),
      handler: async ({ date, status }): Promise<ShowTodosResult> => {
        const todos = this.actions.findTodos(date, status);
        return {
          count: todos.length,
          todos: todos.map(({ id, title, date, time, priority, done }) => ({ id, title, date, time, priority, done })),
        };
      },
    }),
  ];

  private readonly transportEvents = {
    downloadRequired: this.ai.downloadRequired,
    downloadProgress: this.ai.onDownloadProgress,
  };

  /** Ollama via the local bridge; the selected model travels in a header. */
  private readonly ollamaTransport = createHttpTransport({
    baseUrl: '/api/run',
    middleware: [
      (init) => {
        const headers = new Headers(init.headers);
        headers.set('x-ollama-model', this.ai.ollamaModel());
        return { ...init, headers };
      },
    ],
  });

  private readonly chromeToolsTransport = experimental_chrome_tools({
    outputLanguage: 'en',
    timeoutMs: 180_000,
    events: this.transportEvents,
  })();

  /** Native tool-calling chat (Ollama, or Chrome Prompt API with tools). */
  readonly toolChat = chatResource({
    debugName: 'todo-tools-chat',
    system: this.system,
    tools: this.tools,
    transport: {
      name: 'TodoLocalToolsTransport',
      send: (request) =>
        (this.ai.backend() === 'ollama' ? this.ollamaTransport : this.chromeToolsTransport).send(request),
    },
  });

  /** Schema-constrained transports for each backend; the structured chat routes to the detected one. */
  private readonly structuredTransports: Record<Exclude<LocalAiBackend, 'none' | 'ollama'>, Transport> = {
    chrome: experimental_chrome({ outputLanguage: 'en', events: this.transportEvents })(),
    edge: experimental_edge({ events: this.transportEvents })(),
    webllm: experimental_webllm({ engine: this.ai.webllm.hashbrownEngine })(),
  };

  private readonly structuredTransport: Transport = {
    name: 'TodoLocalStructuredTransport',
    send: (request) => {
      const backend = this.ai.backend();
      if (backend === 'none' || backend === 'ollama') {
        return Promise.reject(new TransportError('No on-device model is available.', { retryable: false }));
      }
      return this.structuredTransports[backend].send(request);
    },
  };

  /** Structured JSON chat (Chrome/Edge responseConstraint or WebLLM response_format). */
  readonly structuredChat = structuredChatResource({
    debugName: 'todo-structured-chat',
    system: computed(() => this.system() + STRUCTURED_SUFFIX),
    schema: structuredResponseSchema,
    transport: this.structuredTransport,
  });

  /** Results of applied structured actions, keyed by assistant message id. */
  private readonly appliedResults = signal<ReadonlyMap<string, AppliedResult>>(new Map());

  readonly usesTools = computed(() => this.ai.mode() === 'tools');

  readonly isLoading = computed(() =>
    this.usesTools() ? this.toolChat.isLoading() : this.structuredChat.isLoading(),
  );

  readonly error = computed(() => {
    const chat = this.usesTools() ? this.toolChat : this.structuredChat;
    return chat.sendingError()?.message ?? chat.generatingError()?.message ?? null;
  });

  readonly lines = computed<ChatLine[]>(() =>
    this.usesTools() ? this.toolLines() : this.structuredLines(),
  );

  constructor() {
    // Structured mode: apply the model's actions once each assistant message is complete.
    effect(() => {
      if (this.structuredChat.isLoading()) return;
      const messages = this.structuredChat.value();
      untracked(() => {
        const applied = this.appliedResults();
        let next: Map<string, AppliedResult> | null = null;
        for (const message of messages) {
          if (message.role !== 'assistant' || applied.has(message.id) || !message.content) continue;
          const result: AppliedResult = { activity: [], todoIds: [] };
          for (const action of (message.content.actions ?? []) as TodoAction[]) {
            if (action.type === 'show') {
              const status = action.status === 'unchanged' ? 'all' : action.status;
              result.todoIds.push(...this.actions.findTodos(action.date, status).map((t) => t.id));
            } else {
              result.activity.push(...this.actions.apply(action));
            }
          }
          next ??= new Map(applied);
          next.set(message.id, result);
        }
        if (next) this.appliedResults.set(next);
      });
    });
  }

  send(text: string): void {
    const message = { role: 'user' as const, content: text };
    if (this.usesTools()) this.toolChat.sendMessage(message);
    else this.structuredChat.sendMessage(message);
  }

  stop(): void {
    this.toolChat.stop(true);
    this.structuredChat.stop(true);
  }

  clear(): void {
    this.stop();
    this.toolChat.setMessages([]);
    this.structuredChat.setMessages([]);
  }

  private toolLines(): ChatLine[] {
    return this.toolChat.value().flatMap((m, i): ChatLine[] => {
      switch (m.role) {
        case 'user':
          return [userLine(i, m.content)];
        case 'error':
          return [errorLine(i, m.content)];
        case 'assistant': {
          const activity = m.toolCalls.flatMap((call) => describeToolCall(call));
          const todoIds = m.toolCalls.flatMap((call) => shownTodoIds(call));
          const text = m.content ?? '';
          if (!text && activity.length === 0 && todoIds.length === 0) return [];
          return [{ id: m.id, role: 'assistant', text, activity, todoIds }];
        }
        default:
          return [];
      }
    });
  }

  private structuredLines(): ChatLine[] {
    const applied = this.appliedResults();
    return this.structuredChat.value().flatMap((m, i): ChatLine[] => {
      switch (m.role) {
        case 'user':
          return [userLine(i, m.content)];
        case 'error':
          return [errorLine(i, m.content)];
        case 'assistant': {
          const result = applied.get(m.id);
          const pending = (m.content?.actions ?? [])
            .filter((a) => a?.type !== 'show')
            .map((a) => `${a?.type ?? '…'} ${a?.title || a?.id || ''}…`);
          return [
            {
              id: m.id,
              role: 'assistant',
              text: m.content?.reply ?? '',
              activity: result?.activity ?? pending,
              todoIds: result?.todoIds ?? [],
            },
          ];
        }
        default:
          return [];
      }
    });
  }
}

type AnyToolCall = { name: string; status: string; result?: PromiseSettledResult<unknown> };

function userLine(i: number, content: unknown): ChatLine {
  return { id: `u${i}`, role: 'user', text: stringify(content), activity: [], todoIds: [] };
}

function errorLine(i: number, content: string): ChatLine {
  return { id: `e${i}`, role: 'error', text: content, activity: [], todoIds: [] };
}

/** Ids returned by a finished `showTodos` call. */
function shownTodoIds(call: AnyToolCall): string[] {
  if (call.name !== 'showTodos' || call.status !== 'done' || call.result?.status !== 'fulfilled') return [];
  return (call.result.value as ShowTodosResult).todos.map((t) => t.id);
}

function describeToolCall(call: AnyToolCall): string[] {
  if (call.name === 'showTodos') {
    if (call.status !== 'done') return ['Looking up todos…'];
    return shownTodoIds(call).length ? [] : ['No matching todos'];
  }
  if (call.status !== 'done') return [`Running ${call.name}…`];
  if (call.result?.status === 'rejected') return [`${call.name} failed`];
  const value = call.result?.status === 'fulfilled' ? call.result.value : undefined;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return value as string[];
  if (typeof value === 'string') return [value];
  return [`${call.name} ✓`];
}

function stringify(content: unknown): string {
  return typeof content === 'string' ? content : JSON.stringify(content);
}

const STRUCTURED_SUFFIX = `

Always respond with JSON: a "reply" for the user and an "actions" array.
- create: type "create", id "", fill title, date, time ("none" if no time), priority (low/medium/high), notes ("" if none), status "unchanged".
- update: type "update", the todo id, only the fields that change; "" for strings to keep, "unchanged" for priority/status to keep.
- delete: type "delete", the todo id, other strings "", priority/status "unchanged".
- show (when the user asks to list/show/see todos): type "show", id "", date as YYYY-MM-DD (or "" for all days),
  status "open" / "done" / "unchanged" (= all), other strings "", priority "unchanged". Do not repeat the todos in "reply".`;

function buildSystemPrompt(todos: ReturnType<TodoStore['todos']>): string {
  const today = todayIso();
  const weekday = fromIsoDate(today).toLocaleDateString('en-US', { weekday: 'long' });
  const list = todos.length
    ? todos
        .map((t) => `- ${t.id} | ${t.date}${t.time ? ' ' + t.time : ''} | ${t.priority} | ${t.done ? 'done' : 'open'} | ${t.title}`)
        .join('\n')
    : '(no todos yet)';
  return `You are a concise assistant inside a todo app. You can create, edit and delete todos.
Today is ${weekday}, ${today}. Resolve relative dates ("tomorrow", "next Monday") to YYYY-MM-DD.
When the user asks for a plan or a goal, break it into several concrete todos spread over sensible dates.
Refer to todos by their id. Only change todos the user asked about.
When the user asks to list, show or see todos, call showTodos: the app displays them as cards,
so after it returns, reply with one short sentence and do not repeat the list.

Current todos (id | date time | priority | status | title):
${list}`;
}
