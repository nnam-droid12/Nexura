/** Working-day and timezone arithmetic for customer clocks. */
import { addDays, parseCivil, weekday } from '../civil.js';
import type { CivilDate } from '../types.js';
import type { WorkCalendar } from './types.js';

const DEFAULT_WORKDAYS = [1, 2, 3, 4, 5];

export function isWorkingDay(d: CivilDate, cal: Pick<WorkCalendar, 'holidays' | 'workdays'>): boolean {
  return (cal.workdays ?? DEFAULT_WORKDAYS).includes(weekday(d)) && !cal.holidays.includes(d);
}

/** The n-th working day after `d` (`d` itself is not counted). n = 0 returns `d`. */
export function addWorkingDays(d: CivilDate, n: number, cal: Pick<WorkCalendar, 'holidays' | 'workdays'>): CivilDate {
  if (n < 0) throw new Error('n must be >= 0');
  let cur = d;
  let left = n;
  let guard = 0;
  while (left > 0) {
    cur = addDays(cur, 1);
    if (isWorkingDay(cur, cal)) left--;
    if (++guard > 3660) throw new Error('calendar has no working days');
  }
  return cur;
}

/** Offset of `timeZone` from UTC at `instantMs`, in minutes (e.g. +60 for Europe/Berlin in winter). */
export function zoneOffsetMinutes(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(instantMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(instantMs / 1000) * 1000) / 60000);
}

/** The instant of local wall time `hh:mm:ss` on civil date `d` in `timeZone`, as ISO. */
export function zonedInstant(d: CivilDate, hh: number, mm: number, ss: number, timeZone: string): string {
  const { y, m, d: day } = parseCivil(d);
  const guess = Date.UTC(y, m - 1, day, hh, mm, ss);
  let ms = guess - zoneOffsetMinutes(guess, timeZone) * 60000;
  // second pass settles DST edges
  ms = guess - zoneOffsetMinutes(ms, timeZone) * 60000;
  return new Date(ms).toISOString();
}

/** End of the working day (23:59:59 local) for a civil date. */
export function endOfDay(d: CivilDate, timeZone: string): string {
  return zonedInstant(d, 23, 59, 59, timeZone);
}


