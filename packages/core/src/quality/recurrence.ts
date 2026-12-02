/**
 * Has this happened before? Same part + same defect, same line, and the worst case:
 * a recurrence after an 8D was closed — the corrective action did not work.
 */
import type { DefectCode, QEscape } from './types.js';

export interface Recurrence {
  /** Same part and same defect code within the lookback. */
  samePartDefect: QEscape[];
  /** Any defect on the same line within the lookback (other parts too). */
  sameLine: QEscape[];
  /** Same part + defect whose 8D was closed before this report: ineffective corrective action. */
  afterClosure: QEscape[];
  lookbackDays: number;
}

export function recurrence(
  current: { id?: string; partNo: string; defect: DefectCode; line?: string; reportedAt: string },
  history: QEscape[],
  lookbackDays = 180,
): Recurrence {
  const t = Date.parse(current.reportedAt);
  const from = t - lookbackDays * 86_400_000;
  const prior = history.filter((e) => e.id !== current.id && Date.parse(e.reportedAt) < t && Date.parse(e.reportedAt) >= from);
  const samePartDefect = prior.filter((e) => e.partNo === current.partNo && e.defect === current.defect);
  const sameLine = current.line ? prior.filter((e) => e.line === current.line) : [];
  const afterClosure = samePartDefect.filter((e) => e.closedAt && Date.parse(e.closedAt) < t);
  const byDate = (a: QEscape, b: QEscape) => b.reportedAt.localeCompare(a.reportedAt);
  return { samePartDefect: samePartDefect.sort(byDate), sameLine: sameLine.sort(byDate), afterClosure: afterClosure.sort(byDate), lookbackDays };
}
