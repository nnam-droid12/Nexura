/**
 * Customer clocks for a quality escape, from the customer-specific requirements (CSR):
 *   containment  — N clock hours from notification            (D3)
 *   interim 8D   — N working days, due end of that working day  (D4/D5)
 *   final 8D     — N calendar days, due end of that day        (D8)
 * "Due soon" = the last quarter of the allowed time, or the last 4 hours, whichever is longer.
 */
import { addDays, civilInZone } from '../civil.js';
import { addWorkingDays, endOfDay } from './calendar.js';
import type { Csr, QEscape, WorkCalendar } from './types.js';

export type MilestoneKey = 'containment' | 'interim' | 'final';
export type ClockState = 'met' | 'met_late' | 'open' | 'due_soon' | 'overdue';

export interface Milestone {
  key: MilestoneKey;
  label: string;
  /** 8D discipline(s) this milestone covers. */
  discipline: string;
  /** How the deadline was derived, shown to people. */
  rule: string;
  startAt: string;
  dueAt: string;
  doneAt?: string;
}

export interface ClockStatus extends Milestone {
  state: ClockState;
  /** Positive = time left; negative = overdue by. */
  remainingMs: number;
}

const HOUR = 3_600_000;

export function escapeMilestones(escape: Pick<QEscape, 'reportedAt' | 'containedAt' | 'interimAt' | 'closedAt'>, csr: Csr, cal: WorkCalendar): Milestone[] {
  const start = escape.reportedAt;
  const startCivil = civilInZone(start, cal.timeZone);
  const containmentDue = new Date(Date.parse(start) + csr.containmentHours * HOUR).toISOString();
  const interimCivil = addWorkingDays(startCivil, csr.interimWorkingDays, cal);
  const finalCivil = addDays(startCivil, csr.finalDays);
  return [
    { key: 'containment', label: 'Containment confirmed', discipline: 'D3', rule: `${csr.containmentHours} hours from notification`, startAt: start, dueAt: containmentDue, doneAt: escape.containedAt },
    { key: 'interim', label: 'Interim 8D sent', discipline: 'D4–D5', rule: `${csr.interimWorkingDays} working days (weekends and plant holidays excluded)`, startAt: start, dueAt: endOfDay(interimCivil, cal.timeZone), doneAt: escape.interimAt },
    { key: 'final', label: 'Final 8D closed', discipline: 'D8', rule: `${csr.finalDays} calendar days`, startAt: start, dueAt: endOfDay(finalCivil, cal.timeZone), doneAt: escape.closedAt },
  ];
}

export function clockStatus(m: Milestone, now: string | Date): ClockStatus {
  const nowMs = typeof now === 'string' ? Date.parse(now) : now.getTime();
  const due = Date.parse(m.dueAt);
  if (m.doneAt) {
    const done = Date.parse(m.doneAt);
    return { ...m, state: done <= due ? 'met' : 'met_late', remainingMs: due - done };
  }
  const remainingMs = due - nowMs;
  if (remainingMs < 0) return { ...m, state: 'overdue', remainingMs };
  const span = due - Date.parse(m.startAt);
  const soon = Math.max(span * 0.25, 4 * HOUR);
  return { ...m, state: remainingMs <= soon ? 'due_soon' : 'open', remainingMs };
}

export function escapeClocks(escape: Pick<QEscape, 'reportedAt' | 'containedAt' | 'interimAt' | 'closedAt'>, csr: Csr, cal: WorkCalendar, now: string | Date): ClockStatus[] {
  return escapeMilestones(escape, csr, cal).map((m) => clockStatus(m, now));
}

/** "2 d 4 h", "5 h 10 min", "40 min" — for people, not machines. */
export function formatDuration(ms: number): string {
  const abs = Math.abs(ms);
  const d = Math.floor(abs / (24 * HOUR));
  const h = Math.floor((abs % (24 * HOUR)) / HOUR);
  const m = Math.floor((abs % HOUR) / 60_000);
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  return `${m} min`;
}

/** The most urgent open clock, or undefined when all are met. */
export function nextClock(clocks: ClockStatus[]): ClockStatus | undefined {
  const order: Record<ClockState, number> = { overdue: 0, due_soon: 1, open: 2, met_late: 3, met: 4 };
  return clocks.filter((c) => !c.doneAt).sort((a, b) => order[a.state] - order[b.state] || a.remainingMs - b.remainingMs)[0];
}
