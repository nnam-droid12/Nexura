/**
 * Deterministic time / version expression grammar.
 *
 * One grammar, two uses:
 *  - `findTemporalExpressions(text)`: locate spans (the pre-filter needs ≥1 near commitment language).
 *  - `resolveTemporal(raw, ctx)`: turn the span the extractor quoted into a civil deadline.
 *
 * Policy: when an expression is ambiguous we resolve to the *latest reasonable*
 * deadline (e.g. "by March" → 31 March), so Nexura never calls a promise broken
 * early. Anything we cannot pin down returns `ok: false` → needs_confirmation.
 */
import {
  addDays,
  addMonths,
  addMonthsEnd,
  compareCivil,
  daysInMonth,
  endOfMonth,
  isValidCivil,
  parseCivil,
  quarterEnd,
  quarterOf,
  toCivil,
  weekday,
} from './civil.js';
import type { CivilDate, PromiseKind, PromisedBy, VersionInfo } from './types.js';

export interface TemporalContext {
  /** Civil date the promise was made, in the site timezone. */
  today: CivilDate;
  /** Candidate versions (the linked project's), for "3.2" and "next release". */
  versions?: VersionInfo[];
  /** Preferred project for version disambiguation. */
  projectKey?: string;
  /** Interpretation of slash dates like 04/05. Undefined → only unambiguous ones resolve. */
  dateOrder?: 'DMY' | 'MDY';
}

export interface TemporalSpan {
  raw: string;
  start: number;
  end: number;
  rule: string;
}

export type TemporalResolution =
  | ({ ok: true; kind: PromiseKind } & Omit<PromisedBy, 'raw'>)
  | { ok: false; kind: PromiseKind; reason: TemporalFailure; versionName?: string };

export type TemporalFailure =
  | 'no_expression'
  | 'vague'
  | 'ambiguous_date'
  | 'invalid_date'
  | 'unknown_version'
  | 'ambiguous_version'
  | 'version_has_no_date'
  | 'no_upcoming_version'
  | 'unsupported';

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAYS: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, 'a couple of': 2, couple: 2,
};
const NUM = '(\\d{1,2}|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a couple of)';
const NOT_UNIT = '(?!\\s*(?:%|percent|hours?|hrs?|h\\b|minutes?|mins?|seconds?|secs?|days?|weeks?|months?|gb|mb|kb|ms|x\\b))';

type Resolver = (m: RegExpExecArray, ctx: TemporalContext) => TemporalResolution;
interface Rule { name: string; re: RegExp; resolve: Resolver }

const ok = (kind: PromiseKind, r: Omit<PromisedBy, 'raw'>): TemporalResolution => ({ ok: true, kind, ...r });
const fail = (kind: PromiseKind, reason: TemporalFailure, extra: { versionName?: string } = {}): TemporalResolution => ({ ok: false, kind, reason, ...extra });

const lower = (s: string | undefined) => (s ?? '').toLowerCase();
const monthNum = (s: string | undefined) => MONTHS[lower(s).replace(/\.$/, '')] ?? MONTHS[lower(s).slice(0, 3)]!;

function expandYear(y: string | undefined): number | undefined {
  if (!y) return undefined;
  const n = Number(y);
  return y.length <= 2 ? 2000 + n : n;
}

/** Next occurrence (today or later) of a month/day when no year was given. */
function nextOccurrence(today: CivilDate, m: number, d: number): CivilDate {
  const { y } = parseCivil(today);
  const dd = Math.min(d, daysInMonth(y, m));
  const thisYear = toCivil(y, m, dd);
  return compareCivil(thisYear, today) >= 0 ? thisYear : toCivil(y + 1, m, Math.min(d, daysInMonth(y + 1, m)));
}

function fridayOfWeek(c: CivilDate): CivilDate {
  // ISO week (Mon–Sun). Friday of the same week.
  const wd = weekday(c); // 0 Sun
  const isoDow = wd === 0 ? 7 : wd;
  return addDays(c, 5 - isoDow);
}

function addBusinessDays(c: CivilDate, n: number): CivilDate {
  let d = c;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    const w = weekday(d);
    if (w !== 0 && w !== 6) left--;
  }
  return d;
}

// ---------- versions ----------

function versionTokens(s: string): number[] | null {
  const m = /(\d+(?:\.\d+)*)/.exec(s);
  if (!m) return null;
  const parts = m[1]!.split('.').map(Number);
  while (parts.length > 1 && parts[parts.length - 1] === 0) parts.pop();
  return parts;
}

function sameVersion(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function matchVersion(name: string, ctx: TemporalContext): { version?: VersionInfo; reason?: TemporalFailure } {
  const want = versionTokens(name);
  if (!want) return { reason: 'unknown_version' };
  const all = (ctx.versions ?? []).filter((v) => {
    const t = versionTokens(v.name);
    return t !== null && sameVersion(t, want);
  });
  if (all.length === 0) return { reason: 'unknown_version' };
  const preferred = ctx.projectKey ? all.filter((v) => v.projectKey === ctx.projectKey) : all;
  const pool = preferred.length ? preferred : all;
  if (pool.length > 1) return { reason: 'ambiguous_version' };
  return { version: pool[0]! };
}

function resolveVersion(name: string, ctx: TemporalContext): TemporalResolution {
  const { version, reason } = matchVersion(name, ctx);
  if (!version) return fail('version', reason ?? 'unknown_version', { versionName: name });
  if (!version.releaseDate) {
    return { ok: false, kind: 'version', reason: 'version_has_no_date', versionName: version.name };
  }
  return ok('version', {
    date: version.releaseDate,
    versionId: version.id,
    versionName: version.name,
    precision: 'version',
    derivation: `release date of version ${version.name}`,
  });
}

// ---------- rules ----------

const RULES: Rule[] = [
  {
    name: 'iso_date',
    re: /\b(\d{4})-(\d{2})-(\d{2})\b/gi,
    resolve: (m) => {
      const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (!isValidCivil(y, mo, d)) return fail('date', 'invalid_date');
      return ok('date', { date: toCivil(y, mo, d), precision: 'day', derivation: 'explicit date' });
    },
  },
  {
    name: 'month_day',
    re: new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b(?!:)`, 'gi'),
    resolve: (m, ctx) => explicitDay(monthNum(m[1]), Number(m[2]), expandYear(m[3]), ctx),
  },
  {
    name: 'day_month',
    re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\.?(?:,?\\s+(\\d{4}))?\\b`, 'gi'),
    resolve: (m, ctx) => explicitDay(monthNum(m[2]), Number(m[1]), expandYear(m[3]), ctx),
  },
  {
    name: 'slash_date',
    re: /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/gi,
    resolve: (m, ctx) => {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const y = expandYear(m[3]);
      let day: number;
      let mon: number;
      if (a > 12 && b <= 12) [day, mon] = [a, b];
      else if (b > 12 && a <= 12) [mon, day] = [a, b];
      else if (a === b) [day, mon] = [a, b];
      else if (ctx.dateOrder === 'DMY') [day, mon] = [a, b];
      else if (ctx.dateOrder === 'MDY') [mon, day] = [a, b];
      else return fail('date', 'ambiguous_date');
      return explicitDay(mon, day, y, ctx);
    },
  },
  {
    name: 'relative_day',
    re: /\b(today|tonight|tomorrow|end of (?:the )?day|end of business|eod|cob|close of business)\b/gi,
    resolve: (m, ctx) => {
      const w = lower(m[1]);
      if (w === 'tomorrow') return ok('relative', { date: addDays(ctx.today, 1), precision: 'day', derivation: 'tomorrow' });
      return ok('relative', { date: ctx.today, precision: 'day', derivation: 'same day' });
    },
  },
  {
    name: 'weekday',
    re: /\b(?:(this|next|coming|on|by|until|before)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi,
    resolve: (m, ctx) => {
      const prefix = lower(m[1]);
      const target = WEEKDAYS[lower(m[2])]!;
      const todayW = weekday(ctx.today);
      let delta = (target - todayW + 7) % 7;
      if (prefix === 'next') {
        // "next Friday" = Friday of next calendar week (Mon-start).
        const isoToday = todayW === 0 ? 7 : todayW;
        const isoTarget = target === 0 ? 7 : target;
        delta = 7 - isoToday + isoTarget;
      } else if (prefix === 'before') {
        delta = delta === 0 ? 6 : delta - 1;
      }
      const date = addDays(ctx.today, delta);
      return ok('relative', { date, precision: 'day', derivation: `${prefix ? prefix + ' ' : ''}${m[2]} after ${ctx.today}` });
    },
  },
  {
    name: 'week',
    re: /\b(later this week|this week|end of (?:the )?week|eow|early next week|end of next week|next week)\b/gi,
    resolve: (m, ctx) => {
      const w = lower(m[1]);
      if (w.includes('next')) {
        const nextMon = addDays(fridayOfWeek(ctx.today), 3);
        return ok('relative', { date: addDays(nextMon, 4), precision: 'week', derivation: 'end of next working week' });
      }
      const fri = fridayOfWeek(ctx.today);
      const date = compareCivil(fri, ctx.today) >= 0 ? fri : ctx.today;
      return ok('relative', { date, precision: 'week', derivation: 'end of this working week' });
    },
  },
  {
    name: 'month_relative',
    re: /\b(this month|end of (?:the |this )?month|eom|later this month|next month|end of next month)\b/gi,
    resolve: (m, ctx) => {
      const n = lower(m[1]).includes('next') ? 1 : 0;
      return ok('relative', { date: addMonthsEnd(ctx.today, n), precision: 'month', derivation: n ? 'end of next month' : 'end of this month' });
    },
  },
  {
    name: 'quarter_relative',
    re: /\b(this quarter|end of (?:the |this )?quarter|eoq|next quarter|end of next quarter)\b/gi,
    resolve: (m, ctx) => {
      const { year, q } = quarterOf(ctx.today);
      const n = lower(m[1]).includes('next') ? 1 : 0;
      const idx = year * 4 + (q - 1) + n;
      const y = Math.floor(idx / 4);
      const qq = (idx % 4) + 1;
      return ok('quarter', { date: quarterEnd(y, qq), quarter: `${y}-Q${qq}`, precision: 'quarter', derivation: `end of ${y}-Q${qq}` });
    },
  },
  {
    name: 'quarter',
    re: /\b(?:(\d{4})[\s-]?Q([1-4])|Q([1-4])(?:\s*(?:of\s+)?(?:'(\d{2})|(\d{4})|FY\s?(\d{2,4})))?)\b/gi,
    resolve: (m, ctx) => {
      const q = Number(m[2] ?? m[3]);
      const explicitYear = m[1] ? Number(m[1]) : expandYear(m[4] ?? m[5] ?? m[6]);
      let year: number;
      if (explicitYear) year = explicitYear;
      else {
        const { year: ty } = quarterOf(ctx.today);
        year = compareCivil(quarterEnd(ty, q), ctx.today) >= 0 ? ty : ty + 1;
      }
      return ok('quarter', { date: quarterEnd(year, q), quarter: `${year}-Q${q}`, precision: 'quarter', derivation: `end of ${year}-Q${q}${explicitYear ? '' : ' (next occurrence)'}` });
    },
  },
  {
    name: 'half',
    re: /\b(H[12])(?:\s*(\d{4}))?\b/gi,
    resolve: (m, ctx) => {
      const h = lower(m[1]) === 'h1' ? 1 : 2;
      const { y } = parseCivil(ctx.today);
      let year = m[2] ? Number(m[2]) : y;
      const end = h === 1 ? toCivil(year, 6, 30) : toCivil(year, 12, 31);
      if (!m[2] && compareCivil(end, ctx.today) < 0) year += 1;
      return ok('quarter', { date: h === 1 ? toCivil(year, 6, 30) : toCivil(year, 12, 31), precision: 'half', derivation: `end of H${h} ${year}` });
    },
  },
  {
    name: 'year_relative',
    re: /\b(end of (?:the |this )?year|eoy|this year|next year|end of next year)\b/gi,
    resolve: (m, ctx) => {
      const { y } = parseCivil(ctx.today);
      const year = lower(m[1]).includes('next') ? y + 1 : y;
      return ok('relative', { date: toCivil(year, 12, 31), precision: 'year', derivation: `end of ${year}` });
    },
  },
  {
    name: 'month_name',
    // Not followed by a day number: "by December 18" is a day, handled by month_day.
    re: new RegExp(`\\b(by|in|before|until|for|during|end of|the end of|early|mid|late|end-)[\\s-]*(?:the\\s+)?${MONTH}(?:\\s+(\\d{4}))?\\b(?!\\s*\\d{1,2}(?:st|nd|rd|th)?\\b)`, 'gi'),
    resolve: (m, ctx) => {
      const prep = lower(m[1]);
      const mon = monthNum(m[2]);
      const explicitYear = m[3] ? Number(m[3]) : undefined;
      const { y } = parseCivil(ctx.today);
      let year = explicitYear ?? y;
      if (!explicitYear && compareCivil(endOfMonth(year, mon), ctx.today) < 0) year += 1;
      let date: CivilDate;
      if (prep === 'before') date = addDays(toCivil(year, mon, 1), -1);
      else if (prep === 'early') date = toCivil(year, mon, 10);
      else if (prep === 'mid') date = toCivil(year, mon, 20);
      else date = endOfMonth(year, mon);
      return ok('date', { date, precision: 'month', derivation: `${prep} ${m[2]} ${year}` });
    },
  },
  {
    name: 'in_n',
    re: new RegExp(`\\b(?:in|within)\\s+(?:the\\s+next\\s+)?${NUM}\\s+(business\\s+|working\\s+)?(day|week|month)s?\\b`, 'gi'),
    resolve: (m, ctx) => {
      const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : NUMBER_WORDS[lower(m[1])]!;
      const unit = lower(m[3]);
      let date: CivilDate;
      if (unit === 'day') date = m[2] ? addBusinessDays(ctx.today, n) : addDays(ctx.today, n);
      else if (unit === 'week') date = addDays(ctx.today, n * 7);
      else date = addMonths(ctx.today, n);
      return ok('relative', { date, precision: unit === 'day' ? 'day' : unit === 'week' ? 'week' : 'month', derivation: `${n} ${m[2] ?? ''}${unit}(s) after ${ctx.today}` });
    },
  },
  {
    name: 'next_release',
    re: /\b(?:the\s+)?(next|upcoming|coming|following)\s+(release|version|update|build|deploy(?:ment)?)\b/gi,
    resolve: (_m, ctx) => {
      const upcoming = (ctx.versions ?? [])
        .filter((v) => !v.released && !v.archived && v.releaseDate && compareCivil(v.releaseDate, ctx.today) >= 0)
        .filter((v) => !ctx.projectKey || !v.projectKey || v.projectKey === ctx.projectKey)
        .sort((a, b) => compareCivil(a.releaseDate!, b.releaseDate!));
      const v = upcoming[0];
      if (!v) return fail('version', 'no_upcoming_version');
      return ok('version', { date: v.releaseDate!, versionId: v.id, versionName: v.name, precision: 'version', derivation: `next unreleased version (${v.name}) as of ${ctx.today}` });
    },
  },
  {
    name: 'version_in_release',
    re: /\b(?:in|into|for|with|by|on)\s+(?:the\s+)?(v?\d+\.\d+(?:\.\d+){0,2})\s+(?:release|version|build|update)\b/gi,
    resolve: (m, ctx) => resolveVersion(m[1]!, ctx),
  },
  {
    name: 'version_prefixed',
    re: /\b(?:version|release|rel\.?|build)\s+(v?\d+(?:\.\d+){0,3})\b/gi,
    resolve: (m, ctx) => resolveVersion(m[1]!, ctx),
  },
  {
    name: 'version_v',
    re: /\bv(\d+(?:\.\d+){1,3})\b/gi,
    resolve: (m, ctx) => resolveVersion(m[1]!, ctx),
  },
  {
    name: 'version_suffixed',
    re: /\b(\d+\.\d+(?:\.\d+){0,2})\s+(?:release|version|build|update)\b/gi,
    resolve: (m, ctx) => resolveVersion(m[1]!, ctx),
  },
  {
    name: 'version_in',
    re: new RegExp(`\\b(?:in|into|for|with|by|on)\\s+(?:the\\s+)?(\\d+\\.\\d+(?:\\.\\d+){0,2})\\b${NOT_UNIT}`, 'gi'),
    resolve: (m, ctx) => resolveVersion(m[1]!, ctx),
  },
  {
    name: 'vague',
    re: /\b(soon|shortly|asap|as soon as possible|next sprint|this sprint|in the coming (?:days|weeks|months)|in a few (?:days|weeks|months)|in the near future|a few days|a few weeks)\b/gi,
    resolve: () => fail('relative', 'vague'),
  },
];

function explicitDay(mon: number, day: number, year: number | undefined, ctx: TemporalContext): TemporalResolution {
  if (!mon) return fail('date', 'invalid_date');
  if (year !== undefined) {
    if (!isValidCivil(year, mon, day)) return fail('date', 'invalid_date');
    return ok('date', { date: toCivil(year, mon, day), precision: 'day', derivation: 'explicit date' });
  }
  if (!isValidCivil(2024, mon, day)) return fail('date', 'invalid_date'); // 2024: leap year, allows 29 Feb
  const date = nextOccurrence(ctx.today, mon, day);
  return ok('date', { date, precision: 'day', derivation: 'explicit date (next occurrence)' });
}

/** All temporal spans in `text`, overlaps removed (longest wins, then earliest). */
export function findTemporalExpressions(text: string): TemporalSpan[] {
  const found: TemporalSpan[] = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(text)) !== null) {
      if (m[0].length === 0) { rule.re.lastIndex++; continue; }
      found.push({ raw: m[0], start: m.index, end: m.index + m[0].length, rule: rule.name });
    }
  }
  found.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const kept: TemporalSpan[] = [];
  for (const s of found) {
    if (!kept.some((k) => s.start < k.end && k.start < s.end)) kept.push(s);
  }
  return kept.sort((a, b) => a.start - b.start);
}

/**
 * Resolve a temporal expression deterministically. `raw` may be a short span
 * ("by Friday") or a whole quote; the most specific expression inside it wins.
 */
export function resolveTemporal(raw: string, ctx: TemporalContext): TemporalResolution {
  const spans = findTemporalExpressions(raw);
  if (spans.length === 0) return fail('relative', 'no_expression');
  // Prefer a resolvable span; among those, the most specific (date > version > quarter > relative > vague).
  const order = ['iso_date', 'month_day', 'day_month', 'slash_date', 'version_in_release', 'version_prefixed', 'version_v', 'version_suffixed', 'version_in', 'next_release', 'weekday', 'relative_day', 'in_n', 'week', 'month_name', 'month_relative', 'quarter', 'quarter_relative', 'half', 'year_relative', 'vague'];
  const ranked = [...spans].sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule));
  let firstFailure: TemporalResolution | undefined;
  for (const span of ranked) {
    const rule = RULES.find((r) => r.name === span.rule)!;
    rule.re.lastIndex = 0;
    const m = rule.re.exec(span.raw);
    if (!m) continue;
    const res = rule.resolve(m, ctx);
    if (res.ok) return res;
    firstFailure ??= res;
  }
  return firstFailure ?? fail('relative', 'unsupported');
}

/** Convenience: build a PromisedBy from a resolution. */
export function toPromisedBy(raw: string, res: TemporalResolution): PromisedBy {
  if (!res.ok) return { raw, ...(res.versionName ? { versionName: res.versionName } : {}) };
  const { ok: _ok, kind: _kind, ...rest } = res;
  return { raw, ...rest };
}
