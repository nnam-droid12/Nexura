/**
 * Civil-date arithmetic. Dates are `YYYY-MM-DD` strings in the site timezone;
 * arithmetic is done on UTC midnights so DST never shifts a day.
 */
import type { CivilDate } from './types.js';

export function toCivil(y: number, m: number, d: number): CivilDate {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseCivil(c: CivilDate): { y: number; m: number; d: number } {
  const [y, m, d] = c.split('-').map(Number) as [number, number, number];
  return { y, m, d };
}

function toUtcMs(c: CivilDate): number {
  const { y, m, d } = parseCivil(c);
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): CivilDate {
  const dt = new Date(ms);
  return toCivil(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(c: CivilDate, n: number): CivilDate {
  return fromUtcMs(toUtcMs(c) + n * 86_400_000);
}

export function addMonthsEnd(c: CivilDate, n: number): CivilDate {
  const { y, m } = parseCivil(c);
  const total = y * 12 + (m - 1) + n;
  return endOfMonth(Math.floor(total / 12), (total % 12) + 1);
}

/** Add N months keeping the day where possible (clamped to month end). */
export function addMonths(c: CivilDate, n: number): CivilDate {
  const { y, m, d } = parseCivil(c);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return toCivil(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function endOfMonth(y: number, m: number): CivilDate {
  return toCivil(y, m, daysInMonth(y, m));
}

export function isValidCivil(y: number, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(c: CivilDate): number {
  return new Date(toUtcMs(c)).getUTCDay();
}

export function compareCivil(a: CivilDate, b: CivilDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function daysBetween(from: CivilDate, to: CivilDate): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / 86_400_000);
}

export function quarterOf(c: CivilDate): { year: number; q: 1 | 2 | 3 | 4 } {
  const { y, m } = parseCivil(c);
  return { year: y, q: (Math.floor((m - 1) / 3) + 1) as 1 | 2 | 3 | 4 };
}

export function quarterEnd(year: number, q: number): CivilDate {
  return endOfMonth(year, q * 3);
}

/** The civil date of an instant in an IANA timezone. */
export function civilInZone(instant: string | Date, timeZone: string): CivilDate {
  const date = typeof instant === 'string' ? new Date(instant) : instant;
  if (Number.isNaN(date.getTime())) throw new Error(`invalid instant: ${String(instant)}`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return toCivil(get('year'), get('month'), get('day'));
}
