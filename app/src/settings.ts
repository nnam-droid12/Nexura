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
  /** Confluence space key for the living 8D reports; empty = off. */
  confluenceSpace: string;
  /** Our company name, used to sign drafts to customers. */
  supplierName: string;
  /** Line-stop countdown: hours for a sort crew to reach a customer plant. */
  sortCrewHours: number;
  /** Parts one sort crew checks per hour. */
  sortRatePerHour: number;
  /** Truck time from our warehouse to the customer plant, hours. */
  transitHours: number;
  /** Hours to run a fresh batch of parts. */
  productionHours: number;
  /** Currency symbol for costs. */
  currency: string;
  /** Sort labour per crew-hour. */
  sortCostPerHour: number;
  /** One premium (express) freight run. */
  premiumFreight: number;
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
  supplierName: '',
  confluenceSpace: '',
  sortCrewHours: 4,
  sortRatePerHour: 300,
  transitHours: 6,
  productionHours: 16,
  currency: '£',
  sortCostPerHour: 45,
  premiumFreight: 1800,
};

const clamp = (v: unknown, min: number, max: number, dflt: number) => {
  const x = Number(v);
  return Number.isFinite(x) && x >= min ? Math.min(x, max) : dflt;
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
    supplierName: String(q.supplierName ?? '').trim().slice(0, 120),
    confluenceSpace: String(q.confluenceSpace ?? '').trim().toUpperCase(),
    sortCrewHours: clamp(q.sortCrewHours, 0, 240, DEFAULT_QUALITY.sortCrewHours),
    sortRatePerHour: clamp(q.sortRatePerHour, 1, 100000, DEFAULT_QUALITY.sortRatePerHour),
    transitHours: clamp(q.transitHours, 0, 24 * 60, DEFAULT_QUALITY.transitHours),
    productionHours: clamp(q.productionHours, 0, 24 * 60, DEFAULT_QUALITY.productionHours),
    currency: String(q.currency ?? '£').trim().slice(0, 4) || '£',
    sortCostPerHour: clamp(q.sortCostPerHour, 0, 100000, DEFAULT_QUALITY.sortCostPerHour),
    premiumFreight: clamp(q.premiumFreight, 0, 1000000, DEFAULT_QUALITY.premiumFreight),
    windowHours: Number.isFinite(hours) ? Math.min(Math.max(hours, 0), 24 * 30) : DEFAULT_QUALITY.windowHours,
  };
}

export const isQualityProject = (s: Settings, projectKey: string) => s.quality.projects.includes(projectKey.toUpperCase());
