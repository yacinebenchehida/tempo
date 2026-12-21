import type { Column, Data, Level, Project, Task, TimeEntry, WorkBlock } from './types';
import { PALETTE, MASCOT_KEYS } from './palette';
import { uid, dayKey, startOfWeek, parseDay, DAY } from './time';
import { loadData, saveData } from './native';
import { t as tr } from './i18n.svelte';

export function emptyData(): Data {
  return {
    version: 1,
    projects: [],
    tasks: [],
    entries: [],
    settings: {
      pomodoroWork: 25,
      pomodoroShort: 5,
      pomodoroLong: 15,
      pomodoroLongEvery: 4,
      idleMinutes: 10,
      dueReminders: true,
      language: 'auto',
      hideDoneAfterDays: 14,
      countdownMinutes: 45
    },
    timer: { mode: 'stopwatch', phase: 'idle', taskId: null, subtaskId: null, pomoWorked: 0, pomoDone: 0, breakStart: null, breakLength: 5 },
    meta: { lastDueReminder: null },
    sound: { on: {}, volumes: {}, master: 0.8, mixes: [], withTimer: false }
  };
}

export const db: Data = $state(emptyData());

export type View = 'board' | 'calendar' | 'summaries' | 'history' | 'sounds' | 'settings';

export const ui = $state({
  loaded: false,
  view: 'board' as View,
  filter: 'all' as string, // project id or 'all'
  openTaskId: null as string | null,
  projectEditor: null as string | null, // project id or 'new'
  entryEditor: null as null | { id: string | null; taskId: string | null; day: string },
  idlePrompt: null as null | { since: number; until: number },
  celebrate: null as null | { x: number; y: number; color: string; key: number },
  toast: null as null | { text: string; key: number },
  saveError: null as string | null
});

export const clock = $state({ now: Date.now() });

// ---------- loading & saving ----------

function migrate(raw: any): Data {
  const base = emptyData();
  const data: Data = {
    ...base,
    ...raw,
    settings: { ...base.settings, ...(raw.settings ?? {}) },
    timer: { ...base.timer, ...(raw.timer ?? {}) },
    meta: { ...base.meta, ...(raw.meta ?? {}) },
    sound: { ...base.sound, ...(raw.sound ?? {}) }
  };
  // Tasks from before "planned week" existed count as planned this week.
  const monday = thisMonday();
  for (const t of data.tasks) {
    t.workBlocks ??= [];
    if (t.plannedWeek === undefined) t.plannedWeek = t.column === 'week' || t.column === 'doing' ? monday : null;
    for (const s of t.subtasks) {
      s.due ??= null;
      s.estimate ??= 0;
    }
  }
  return data;
}

export const thisMonday = (now = Date.now()) => dayKey(startOfWeek(now));

/** Mark a task as planned for the current week, the first time it is. */
export function planIfNeeded(t: Task) {
  if (!t.plannedWeek && (t.column === 'week' || t.column === 'doing')) t.plannedWeek = thisMonday();
}

/** Whole weeks a task has stayed unfinished since the week it was planned for. */
export function carriedWeeks(t: Task, now: number): number {
  if (!t.plannedWeek || t.column === 'done' || t.column === 'todo') return 0;
  const diff = startOfWeek(now).getTime() - parseDay(t.plannedWeek).getTime();
  return Math.max(0, Math.round(diff / (7 * DAY)));
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastSaved = '';

export async function init() {
  try {
    const text = await loadData();
    if (text) Object.assign(db, migrate(JSON.parse(text)));
  } catch (e) {
    ui.saveError = tr('Could not read your data file: {e}', { e: String(e) });
  }
  lastSaved = JSON.stringify(db);
  ui.loaded = true;

  $effect.root(() => {
    $effect(() => {
      const json = JSON.stringify(db);
      if (json === lastSaved) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => flush(json), 400);
    });
  });
  window.addEventListener('beforeunload', () => {
    const json = JSON.stringify(db);
    if (json !== lastSaved) saveData(json);
  });
}

async function flush(json: string) {
  try {
    await saveData(json);
    lastSaved = json;
    ui.saveError = null;
  } catch (e) {
    ui.saveError = tr('Saving failed: {e}', { e: String(e) });
  }
}

export function toast(text: string) {
  ui.toast = { text, key: Date.now() };
}

// ---------- lookups ----------

export const projectById = (id: string | null | undefined) => db.projects.find((p) => p.id === id);
export const taskById = (id: string | null | undefined) => db.tasks.find((t) => t.id === id);
export const activeProjects = () => db.projects.filter((p) => !p.archived).sort((a, b) => a.order - b.order);

// ---------- projects ----------

export function nextColor(): string {
  const used = new Set(db.projects.filter((p) => !p.archived).map((p) => p.color));
  return (PALETTE.find((c) => !used.has(c.hex)) ?? PALETTE[db.projects.length % PALETTE.length]).hex;
}

export function nextMascot(): string {
  const used = new Set(db.projects.map((p) => p.mascot));
  const free = MASCOT_KEYS.filter((k) => !used.has(k));
  const pool = free.length ? free : MASCOT_KEYS;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function createProject(fields: Pick<Project, 'name' | 'color' | 'mascot'>): Project {
  const p: Project = {
    id: uid(),
    archived: false,
    createdAt: Date.now(),
    order: Math.max(0, ...db.projects.map((x) => x.order)) + 1,
    ...fields
  };
  db.projects.push(p);
  return p;
}

export function updateProject(id: string, fields: Partial<Project>) {
  const p = projectById(id);
  if (p) Object.assign(p, fields);
}

export function deleteProject(id: string) {
  const taskIds = new Set(db.tasks.filter((t) => t.projectId === id).map((t) => t.id));
  if (db.timer.taskId && taskIds.has(db.timer.taskId)) {
    db.timer.phase = 'idle';
    db.timer.taskId = null;
    db.timer.subtaskId = null;
  }
  db.entries = db.entries.filter((e) => e.projectId !== id);
  db.tasks = db.tasks.filter((t) => t.projectId !== id);
  db.projects = db.projects.filter((p) => p.id !== id);
  if (ui.filter === id) ui.filter = 'all';
}

// ---------- tasks ----------

export function createTask(projectId: string, column: Column, title: string, extra: Partial<Task> = {}): Task {
  const t: Task = {
    id: uid(),
    projectId,
    title: title.trim() || tr('Untitled task'),
    workBlocks: [],
    column,
    priority: 2 as Level,
    difficulty: 2 as Level,
    due: null,
    estimate: 0,
    subtasks: [],
    notes: '',
    order: Math.max(0, ...db.tasks.filter((x) => x.column === column).map((x) => x.order)) + 1,
    createdAt: Date.now(),
    completedAt: column === 'done' ? Date.now() : null,
    ...extra
  };
  planIfNeeded(t);
  db.tasks.push(t);
  return t;
}

export function updateTask(id: string, fields: Partial<Task>) {
  const t = taskById(id);
  if (!t) return;
  if (fields.column && fields.column !== t.column) {
    setColumn(t, fields.column);
    delete fields.column;
  }
  if (fields.projectId && fields.projectId !== t.projectId) {
    for (const e of db.entries) if (e.taskId === id) e.projectId = fields.projectId;
  }
  Object.assign(t, fields);
}

function setColumn(t: Task, column: Column) {
  t.column = column;
  t.completedAt = column === 'done' ? Date.now() : null;
  if (column === 'todo') t.plannedWeek = null;
  planIfNeeded(t);
}

/** Move a task to a column, placing it before `beforeId` (or at the end). */
export function moveTask(id: string, column: Column, beforeId: string | null) {
  const t = taskById(id);
  if (!t) return;
  const list = db.tasks.filter((x) => x.column === column && x.id !== id).sort((a, b) => a.order - b.order);
  const idx = beforeId ? list.findIndex((x) => x.id === beforeId) : -1;
  list.splice(idx < 0 ? list.length : idx, 0, t);
  list.forEach((x, i) => (x.order = i + 1));
  if (t.column !== column) setColumn(t, column);
}

export function deleteTask(id: string) {
  db.entries = db.entries.filter((e) => e.taskId !== id);
  db.tasks = db.tasks.filter((t) => t.id !== id);
  if (db.timer.taskId === id) {
    db.timer.phase = 'idle';
    db.timer.taskId = null;
    db.timer.subtaskId = null;
  }
  if (ui.openTaskId === id) ui.openTaskId = null;
}

// ---------- time entries ----------

/** Plan or unplan a work day for a task (one block per day). */
export function toggleWorkDay(t: Task, day: string) {
  const blocks = t.workBlocks ?? [];
  t.workBlocks = blocks.some((b) => b.day === day)
    ? blocks.filter((b) => b.day !== day)
    : [...blocks, { day, from: null, to: null }].sort((x, y) => (x.day < y.day ? -1 : 1));
}

export const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Length of a timed block in ms, or 0 when it has no (valid) time range. */
export function blockLength(b: WorkBlock): number {
  if (!b.from || !b.to) return 0;
  return Math.max(0, minutesOf(b.to) - minutesOf(b.from)) * 60000;
}

/** Planned time for one block (ms): its time range if it has one, otherwise
 *  an even share of the estimate left after the timed blocks. */
export function plannedFor(t: Task, b: WorkBlock): number {
  const len = blockLength(b);
  if (len) return len;
  const blocks = t.workBlocks ?? [];
  const untimed = blocks.filter((x) => !blockLength(x)).length;
  const timed = blocks.reduce((a, x) => a + blockLength(x), 0);
  if (!t.estimate || !untimed) return 0;
  return Math.max(0, t.estimate * 60000 - timed) / untimed;
}

/** Time logged on a task during one calendar day. */
export function taskTimeOnDay(taskId: string, day: string, now: number): number {
  const from = parseDay(day).getTime();
  const to = from + DAY;
  let ms = 0;
  for (const e of db.entries) {
    if (e.taskId !== taskId) continue;
    ms += Math.max(0, Math.min(e.end ?? now, to) - Math.max(e.start, from));
  }
  return ms;
}

export function subtaskTime(taskId: string, subtaskId: string, now: number): number {
  let ms = 0;
  for (const e of db.entries) if (e.taskId === taskId && e.subtaskId === subtaskId) ms += (e.end ?? now) - e.start;
  return ms;
}

export function taskTime(taskId: string, now: number): number {
  let ms = 0;
  for (const e of db.entries) if (e.taskId === taskId) ms += (e.end ?? now) - e.start;
  return ms;
}

export function addEntry(taskId: string, start: number, end: number, subtaskId: string | null = null): TimeEntry | null {
  const t = taskById(taskId);
  if (!t || end <= start) return null;
  const e: TimeEntry = { id: uid(), taskId, subtaskId, projectId: t.projectId, start, end, kind: 'manual' };
  db.entries.push(e);
  return e;
}

export function updateEntry(id: string, fields: Partial<TimeEntry>) {
  const e = db.entries.find((x) => x.id === id);
  if (!e) return;
  Object.assign(e, fields);
  if (fields.taskId) {
    const t = taskById(fields.taskId);
    if (t) e.projectId = t.projectId;
  }
}

export function deleteSubtask(task: Task, subtaskId: string) {
  task.subtasks = task.subtasks.filter((x) => x.id !== subtaskId);
  // Its time stays with the task.
  for (const e of db.entries) if (e.subtaskId === subtaskId) e.subtaskId = null;
  if (db.timer.subtaskId === subtaskId) db.timer.subtaskId = null;
}

export function deleteEntry(id: string) {
  db.entries = db.entries.filter((e) => e.id !== id);
}
