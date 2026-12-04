/** Admin settings, stored in Forge KVS. */
import { kvs } from '@forge/kvs';

export interface Settings { quality: QualitySettings }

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
  /** Ordinary Jira space where photo inspections are handed to the Photo Inspector agent; empty = off. */
  inspectionSpace: string;
}

export const DEFAULT_QUALITY: QualitySettings = {
  projects: [],
  actionsProject: '',
  taskType: 'Task',
  createTasks: true,
  timeZone: 'Europe/London',
  holidays: ['2026-12-25', '2026-12-28', '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28'],
  windowHours: 48,
  inspectionSpace: '',
};

const KEY = 'nexura:settings';

export async function getSettings(): Promise<Settings> {
  const stored = (await kvs.get(KEY)) as Partial<Settings> | undefined;
  return { quality: { ...DEFAULT_QUALITY, ...(stored?.quality ?? {}) } };
}

export async function saveSettings(input: Partial<Settings>): Promise<Settings> {
  const cur = await getSettings();
  const s: Settings = { quality: validateQuality({ ...cur.quality, ...(input.quality ?? {}) }) };
  await kvs.set(KEY, s);
  return s;
}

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
    inspectionSpace: String(q.inspectionSpace ?? '').trim().toUpperCase(),
    windowHours: Number.isFinite(hours) ? Math.min(Math.max(hours, 0), 24 * 30) : DEFAULT_QUALITY.windowHours,
  };
}

export const isQualityProject = (s: Settings, projectKey: string) => s.quality.projects.includes(projectKey.toUpperCase());
