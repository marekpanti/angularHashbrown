export type Priority = 'low' | 'medium' | 'high';

export interface Todo {
  id: string;
  title: string;
  notes: string;
  /** ISO date, YYYY-MM-DD */
  date: string;
  /** 24h time, HH:mm, or empty when the todo has no time */
  time: string;
  priority: Priority;
  done: boolean;
  createdAt: number;
}

export type TodoDraft = Omit<Todo, 'id' | 'done' | 'createdAt'>;

export type TodoPatch = Partial<Omit<Todo, 'id' | 'createdAt'>>;

export const PRIORITIES: readonly Priority[] = ['low', 'medium', 'high'];

/** Local-time YYYY-MM-DD for a date. */
export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

/** Parses YYYY-MM-DD as a local date (not UTC). */
export function fromIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return toIsoDate(fromIsoDate(value)) === value;
}

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function compareTodos(a: Todo, b: Todo): number {
  return (
    a.date.localeCompare(b.date) ||
    (a.time || '99:99').localeCompare(b.time || '99:99') ||
    a.createdAt - b.createdAt
  );
}
