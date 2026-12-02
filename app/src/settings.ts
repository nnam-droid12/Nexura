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
}

export const DEFAULT_SETTINGS: Settings = {
  watchedProjects: [],
  atRiskDays: 5,
  timeZone: 'UTC',
  aiMode: 'rules',
  model: 'claude-haiku-5-5',
  excludedAuthors: [],
  notes: { recorded: true, breaks: true, pmComments: true, coach: true, askMissing: true, brief: true },
};

const KEY = 'nexura:settings';

export async function getSettings(): Promise<Settings> {
  const stored = (await kvs.get(KEY)) as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}), notes: { ...DEFAULT_SETTINGS.notes, ...(stored?.notes ?? {}) } };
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
