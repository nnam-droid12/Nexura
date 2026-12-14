/**
 * The 8D closure letter: what the customer receives when the complaint is resolved. Built only
 * from the closed 8D record and recorded sort results, never from a model. Sent only when the
 * closure gate passes, so every section has a recorded answer.
 */
import { doc, p, strong, t, ul, type AdfInline } from '../adfkit.js';
import { DEFECT_LABEL } from './defects.js';
import { closureGate, sortSummary, type EightD, type SortResult } from './eightd.js';
import { fmtInstant } from './notes.js';
import type { QCustomer, QEscape, QPart } from './types.js';

const n = (x: number) => x.toLocaleString('en-GB');
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export interface ClosureInput {
  escape: Pick<QEscape, 'partNo' | 'lotNos' | 'defect' | 'customerId' | 'reportedAt'>;
  part?: QPart;
  customer?: QCustomer;
  eightD: EightD;
  sorts: SortResult[];
  supplier: string;
  complaintKey?: string;
  timeZone: string;
}

export function closureLetter(c: ClosureInput): { ok: true; doc: ReturnType<typeof doc>; text: string } | { ok: false; missing: string[] } {
  const gate = closureGate(c.eightD);
  if (!gate.ok) return { ok: false, missing: gate.missing };
  const e = c.escape;
  const d = c.eightD;
  const cpn = c.part?.customerPartNos?.[e.customerId];
  const partText = `${c.part ? `${c.part.partNo} ${c.part.name}` : e.partNo}${cpn ? ` (your ${cpn})` : ''}`;
  const defect = DEFECT_LABEL[e.defect].toLowerCase();
  const sorts = c.sorts.length ? c.sorts : d.d3Containment?.sorts ?? [];
  const s = sortSummary(sorts);
  const ref = c.complaintKey ? ` (${c.complaintKey})` : '';

  const rows: [string, string][] = [
    ['Containment', sorts.length
      ? `${n(s.inspected)} pcs inspected, ${n(s.rejected)} rejected (${s.rejectRatePct}%), at ${list([...new Set(sorts.map((x) => x.location))])}. Verified ${fmtInstant(d.d3Containment!.verifiedAt!, c.timeZone)}.`
      : `Verified ${fmtInstant(d.d3Containment!.verifiedAt!, c.timeZone)}.${d.d3Containment?.description ? ` ${d.d3Containment.description}` : ''}`],
    ['Why it happened', d.d4RootCause!.occurrence!.trim()],
    ['Why it was not detected', d.d4RootCause!.escape!.trim()],
    ['Corrective actions', d.d5Actions!.trim()],
    ['Implemented', `${fmtInstant(d.d6Implemented!.at!, c.timeZone)}; effectiveness verified${d.d6Implemented?.evidence ? `: ${d.d6Implemented.evidence}` : '.'}`],
    ['Prevention', `PFMEA and control plan updated.${d.d7Prevent?.lessonsLearned ? ` ${d.d7Prevent.lessonsLearned}` : ''}`],
  ];
  const opening = `We have completed the 8D for the ${defect} on ${partText}${e.lotNos.length ? `, lot ${list(e.lotNos)}` : ''}, which you reported on ${fmtInstant(e.reportedAt, c.timeZone)}${ref}. Here is the summary:`;
  const closing = 'Please reply to this email if you need the full 8D report or want to review the evidence. Thank you for your patience while we contained and corrected this.';
  const sign = `Regards, ${c.supplier}`;
  const items: AdfInline[][] = rows.map(([k, v]) => [strong(`${k}: `), t(v)]);
  return {
    ok: true,
    doc: doc(p(t(`Dear ${c.customer?.name ?? 'customer'} supplier quality,`)), p(t(opening)), ul(...items), p(t(closing)), p(t(sign))),
    text: [opening, ...rows.map(([k, v]) => `- ${k}: ${v}`), closing, sign].join('\n'),
  };
}
