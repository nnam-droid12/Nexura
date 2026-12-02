/** Admin settings, stored in Forge KVS. */
import { kvs } from '@forge/kvs';

export interface Settings {
  /** Project keys to watch for customer-facing comments. Empty = all projects. */
  watchedProjects: string[];
  /** Days before a deadline at which an unfinished promise becomes "at risk". */
  atRiskDays: number;
  /** IANA timezone used to interpret "by Friday", "end of month", etc. */
  timeZone: string;
  /** rules = deterministic extraction, no AI (default, no cost); llm = optional Forge LLM extraction, still verified by code. */
  aiMode: 'llm' | 'rules';
  model: string;
  /** Account IDs never treated as internal promise makers (e.g. bots). */
  excludedAuthors: string[];
  /** Slash-date convention for 04/05. */
  dateOrder?: 'DMY' | 'MDY';
  /** What Nexura writes into Jira (internal notes on support tickets, impact comments for PMs). */
  notes: { recorded: boolean; breaks: boolean; pmComments: boolean; coach: boolean; askMissing: boolean; brief: boolean };
  /** Quality escapes: where customer complaints arrive and how the plant counts time. */
  quality: QualitySettings;
}

export interface QualitySettings {
  /** Service projects whose new requests are customer quality complaints. */
  projects: string[];
  /** Project for containment tasks; empty = create them in the complaint's own project. */
  actionsProject: string;
  /** Issue type name for containment tasks. */
  taskType: string;
  createTasks: boolean;
  /** Plant timezone for clocks and working days. */
  timeZone: string;
  /** Plant holidays, YYYY-MM-DD. */
  holidays: string[];
  /** Suspect window either side of a reported lot, hours. */
  windowHours: number;
}

export const DEFAULT_QUALITY: QualitySettings = {
  projects: [],
  actionsProject: '',
  taskType: 'Task',
  createTasks: true,
  timeZone: 'Europe/London',
  holidays: ['2026-12-25', '2026-12-28', '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28'],
  windowHours: 48,
};

export const DEFAULT_SETTINGS: Settings = {
  watchedProjects: [],
  atRiskDays: 5,
  timeZone: 'UTC',
  aiMode: 'rules',
  model: 'claude-haiku-5-5',
  excludedAuthors: [],
  notes: { recorded: true, breaks: true, pmComments: true, coach: true, askMissing: true, brief: true },
  quality: DEFAULT_QUALITY,
};

const KEY = 'nexura:settings';

export async function getSettings(): Promise<Settings> {
  const stored = (await kvs.get(KEY)) as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}), notes: { ...DEFAULT_SETTINGS.notes, ...(stored?.notes ?? {}) }, quality: { ...DEFAULT_QUALITY, ...(stored?.quality ?? {}) } };
}

export function validateSettings(input: Partial<Settings>): Settings {
  const s = { ...DEFAULT_SETTINGS, ...input };
  const days = Math.round(Number(s.atRiskDays));
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: s.timeZone });
  } catch {
    throw new Error(`Unknown timezone: ${s.timeZone}`);
  }
  return {
    watchedProjects: [...new Set((s.watchedProjects ?? []).map((p) => String(p).trim().toUpperCase()).filter(Boolean))],
    atRiskDays: Number.isFinite(days) ? Math.min(Math.max(days, 0), 60) : DEFAULT_SETTINGS.atRiskDays,
    timeZone: s.timeZone,
    aiMode: s.aiMode === 'llm' ? 'llm' : 'rules',
    model: String(s.model || DEFAULT_SETTINGS.model),
    excludedAuthors: [...new Set((s.excludedAuthors ?? []).map(String).filter(Boolean))],
    notes: Object.fromEntries(Object.entries(DEFAULT_SETTINGS.notes).map(([k, d]) => [k, typeof (input.notes as Record<string, unknown> | undefined)?.[k] === 'boolean' ? (input.notes as Record<string, boolean>)[k] : d])) as Settings['notes'],
    quality: validateQuality({ ...DEFAULT_QUALITY, ...(input.quality ?? {}) }),
    ...(s.dateOrder === 'DMY' || s.dateOrder === 'MDY' ? { dateOrder: s.dateOrder } : {}),
  };
}

export async function saveSettings(input: Partial<Settings>): Promise<Settings> {
  const s = validateSettings(input);
  await kvs.set(KEY, s);
  return s;
}

export const isWatched = (s: Settings, projectKey: string) =>
  s.watchedProjects.length === 0 || s.watchedProjects.includes(projectKey.toUpperCase());

export function validateQuality(q: QualitySettings): QualitySettings {
  try { new Intl.DateTimeFormat('en-US', { timeZone: q.timeZone }); } catch { throw new Error(`Unknown plant timezone: ${q.timeZone}`); }
  const hours = Math.round(Number(q.windowHours));
  return {
    projects: [...new Set((q.projects ?? []).map((p) => String(p).trim().toUpperCase()).filter(Boolean))],
    actionsProject: String(q.actionsProject ?? '').trim().toUpperCase(),
    taskType: String(q.taskType || 'Task').trim(),
    createTasks: q.createTasks !== false,
    timeZone: q.timeZone,
    holidays: [...new Set((q.holidays ?? []).map(String).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort(),
    windowHours: Number.isFinite(hours) ? Math.min(Math.max(hours, 0), 24 * 30) : DEFAULT_QUALITY.windowHours,
  };
}

export const isQualityProject = (s: Settings, projectKey: string) => s.quality.projects.includes(projectKey.toUpperCase());
