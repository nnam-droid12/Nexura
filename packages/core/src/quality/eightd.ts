/**
 * The 8D record and the rules that decide when it may close, or when a held lot may be released.
 * The workflow validator calls these; the UI shows the same "what's missing" list.
 */
import { DEFECT_LABEL } from './defects.js';
import type { Exposure } from './trace.js';
import type { QCustomer, QEscape, QPart } from './types.js';

export interface SortResult { location: string; inspected: number; rejected: number; at: string; lotNos?: string[] }

export interface EightD {
  d1Team?: string[];
  d2Problem?: string;
  d3Containment?: { description?: string; verifiedAt?: string; sorts?: SortResult[] };
  d4RootCause?: { occurrence?: string; escape?: string; verified?: boolean };
  d5Actions?: string;
  d6Implemented?: { at?: string; evidence?: string; verifiedEffective?: boolean; verifiedBy?: string };
  d7Prevent?: { pfmeaUpdated?: boolean; controlPlanUpdated?: boolean; lessonsLearned?: string };
  d8ClosedAt?: string;
}

export interface GateResult { ok: boolean; missing: string[] }

/** May this 8D be closed? Mirrors what an OEM SQE checks before accepting closure. */
export function closureGate(e: EightD): GateResult {
  const missing: string[] = [];
  if (!e.d1Team?.length) missing.push('D1: name the team');
  if (!e.d2Problem?.trim()) missing.push('D2: problem description');
  if (!e.d3Containment?.verifiedAt) missing.push('D3: containment verified (sort results recorded)');
  if (!e.d4RootCause?.occurrence?.trim()) missing.push('D4: occurrence root cause (why it was made)');
  if (!e.d4RootCause?.escape?.trim()) missing.push('D4: escape root cause (why it was not detected)');
  if (!e.d4RootCause?.verified) missing.push('D4: root cause verified (turned on and off)');
  if (!e.d5Actions?.trim()) missing.push('D5: permanent corrective actions chosen');
  if (!e.d6Implemented?.at) missing.push('D6: corrective actions implemented');
  if (!e.d6Implemented?.verifiedEffective) missing.push('D6: effectiveness verified with evidence');
  if (!e.d7Prevent?.pfmeaUpdated) missing.push('D7: PFMEA updated');
  if (!e.d7Prevent?.controlPlanUpdated) missing.push('D7: control plan updated');
  return { ok: missing.length === 0, missing };
}

/** May a lot on hold be released? Every piece must have been sorted, and rejects segregated. */
export function releaseGate(lot: { lotNo: string; qtyOnHand: number }, sorts: SortResult[]): GateResult {
  const forLot = sorts.filter((s) => !s.lotNos || s.lotNos.includes(lot.lotNo));
  const inspected = forLot.reduce((a, s) => a + s.inspected, 0);
  const missing: string[] = [];
  if (!forLot.length) missing.push(`No sort result recorded for lot ${lot.lotNo}`);
  else if (inspected < lot.qtyOnHand) missing.push(`Only ${inspected} of ${lot.qtyOnHand} pcs of lot ${lot.lotNo} have been sorted`);
  return { ok: missing.length === 0, missing };
}

/** Containment effectiveness from sort results: reject rate and whether the sort found the problem. */
export function sortSummary(sorts: SortResult[]): { inspected: number; rejected: number; rejectRatePct: number } {
  const inspected = sorts.reduce((a, s) => a + s.inspected, 0);
  const rejected = sorts.reduce((a, s) => a + s.rejected, 0);
  return { inspected, rejected, rejectRatePct: inspected ? Math.round((rejected / inspected) * 10000) / 100 : 0 };
}

/** Parses sort results pasted as CSV/TSV: `location, inspected, rejected[, lots]` with an optional header. */
export function parseSortCsv(text: string, at: string): SortResult[] {
  const out: SortResult[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split(/[,\t;]/).map((c) => c.trim());
    if (cells.length < 3) continue;
    const inspected = Number(cells[1]!.replace(/[^\d]/g, ''));
    const rejected = Number(cells[2]!.replace(/[^\d]/g, ''));
    if (!cells[0] || !/\d/.test(cells[1]!) || Number.isNaN(inspected) || Number.isNaN(rejected)) continue;
    out.push({ location: cells[0], inspected, rejected, at, ...(cells[3] ? { lotNos: cells[3].split(/\s+|\|/).filter(Boolean) } : {}) });
  }
  return out;
}

/**
 * D2 problem description (5W2H), built only from recorded facts.
 * The Rovo agent may rephrase it; the facts stay these.
 */
export function draftProblemStatement(args: {
  escape: Pick<QEscape, 'partNo' | 'lotNos' | 'defect' | 'defectQty' | 'reportedAt' | 'plant'>;
  part?: QPart;
  customer?: QCustomer;
  exposure?: Exposure;
  defectEvidence?: string;
}): string {
  const { escape: e, part, customer, exposure: ex } = args;
  const lotsInfo = ex?.suspects.filter((s) => e.lotNos.includes(s.lot.lotNo)) ?? [];
  const made = lotsInfo.map((s) => `${s.lot.lotNo} (${s.lot.producedAt.slice(0, 10)}, ${s.lot.line}${s.lot.tool ? `, ${s.lot.tool}` : ''})`).join('; ');
  const lines = [
    `What: ${DEFECT_LABEL[e.defect]} on ${part ? `${part.name} ` : ''}${e.partNo}${args.defectEvidence ? ` (customer wording: "${args.defectEvidence}")` : ''}.`,
    `Where: found by ${customer?.name ?? 'the customer'}${e.plant ? `, ${e.plant}` : ''}.`,
    `When: reported ${e.reportedAt.slice(0, 16).replace('T', ' ')} UTC${made ? `; produced ${made}` : ''}.`,
    `Who: reported by ${customer?.name ?? 'the customer'}; supplier quality owns the response.`,
    `How many: ${e.defectQty ?? 'unknown'} nonconforming pcs reported${ex ? `; ${ex.totals.atRisk.toLocaleString('en-GB')} suspect pcs across ${ex.suspects.length} lots (${ex.totals.warehouse} in our warehouse, ${ex.totals.inTransit} in transit, ${ex.totals.delivered} delivered)` : ''}.`,
    `How detected: at the customer, not by our controls — an escape.`,
    `Why it matters: ${part?.safety ? 'safety / special characteristic; ' : ''}nonconforming parts reached the customer.`,
  ];
  return lines.join('\n');
}
