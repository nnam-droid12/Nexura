/**
 * The 8D report as a Confluence page (storage format), kept up to date by Nexura.
 * Facts come from the analysis and the 8D record; empty disciplines say what is still missing,
 * so the page is honest about where the 8D stands.
 */
import type { EscapeAnalysis, QualityWorld } from './analyze.js';
import { money } from './cost.js';
import { DEFECT_LABEL } from './defects.js';
import { closureGate, sortSummary, type EightD, type SortResult } from './eightd.js';
import { fmtInstant, reasonText } from './notes.js';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (x: number) => x.toLocaleString('en-GB');
const status = (title: string, colour: 'Green' | 'Yellow' | 'Red' | 'Grey' | 'Blue') =>
  `<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">${esc(title)}</ac:parameter><ac:parameter ac:name="colour">${colour}</ac:parameter></ac:structured-macro>`;
const panel = (kind: 'info' | 'note' | 'warning' | 'tip', html: string) => `<ac:structured-macro ac:name="${kind}"><ac:rich-text-body>${html}</ac:rich-text-body></ac:structured-macro>`;
const table = (head: string[], rows: string[][]) => `<table><tbody><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const missing = (what: string) => `<p>${status('Open', 'Grey')} <em>${esc(what)}</em></p>`;

export interface ReportInput {
  analysis: EscapeAnalysis;
  world: QualityWorld;
  eightD: EightD;
  sorts: SortResult[];
  complaintKey: string;
  site?: string | null;
  tasks: { key: string; title: string; done: boolean }[];
  supplier?: string;
  now: string | Date;
}

export function eightDTitle(i: Pick<ReportInput, 'analysis' | 'world' | 'complaintKey'>): string {
  const e = i.analysis.escape;
  const cust = e ? i.world.customers.find((c) => c.id === e.customerId)?.name : undefined;
  return `8D ${i.complaintKey}: ${cust ?? 'Customer'} ${e?.partNo ?? ''} ${e ? DEFECT_LABEL[e.defect].toLowerCase() : ''}`.replace(/\s+/g, ' ').trim();
}

export function eightDReportHtml(i: ReportInput): string {
  const a = i.analysis;
  const e = a.escape;
  const w = i.world;
  const tz = w.calendar.timeZone;
  const d = i.eightD;
  const link = (k: string) => (i.site ? `<a href="${esc(`${i.site}/browse/${k}`)}">${esc(k)}</a>` : esc(k));
  if (!e) return `<p>Nexura could not identify the part and customer for ${esc(i.complaintKey)} yet.</p>`;
  const cust = w.customers.find((c) => c.id === e.customerId);
  const part = w.parts.find((p) => p.partNo === e.partNo);
  const cpn = part?.customerPartNos?.[e.customerId];
  const gate = closureGate({ ...d, d3Containment: { ...d.d3Containment, sorts: i.sorts } });
  const out: string[] = [];

  out.push(panel('info', `<p><strong>Live 8D report</strong>, kept up to date by Nexura from ${link(i.complaintKey)} and the traceability register. Last updated ${esc(fmtInstant(new Date(i.now).toISOString(), tz))} (${esc(tz)}). Edits on this page are overwritten: change the 8D in Jira.</p>`));
  out.push(table(['Customer', 'Part', 'Defect', 'Reported', 'Status'], [[
    esc(`${cust?.name ?? e.customerId}${e.plant ? `, ${e.plant}` : ''}`),
    esc(`${e.partNo}${part ? ` ${part.name}` : ''}${cpn ? ` (their ${cpn})` : ''}`),
    esc(`${DEFECT_LABEL[e.defect]}${e.defectQty !== undefined ? `, ${n(e.defectQty)} pcs` : ''}${e.lotNos.length ? `, lot ${e.lotNos.join(', ')}` : ''}`),
    esc(fmtInstant(e.reportedAt, tz)),
    d.d8ClosedAt ? status('Closed', 'Green') : gate.ok ? status('Ready to close', 'Blue') : status(`${gate.missing.length} items open`, 'Yellow'),
  ]]));

  if (a.clocks.length) {
    out.push('<h2>Customer deadlines</h2>');
    out.push(table(['Milestone', 'Due', 'State'], a.clocks.map((c) => [
      esc(`${c.label} (${c.discipline})`), esc(fmtInstant(c.dueAt, tz)),
      c.doneAt ? status(c.state === 'met' ? `Met ${fmtInstant(c.doneAt, tz)}` : `Late ${fmtInstant(c.doneAt, tz)}`, c.state === 'met' ? 'Green' : 'Red') : status(c.state === 'overdue' ? 'Overdue' : c.state === 'due_soon' ? 'Due soon' : 'Open', c.state === 'overdue' ? 'Red' : c.state === 'due_soon' ? 'Yellow' : 'Grey'),
    ])));
  }

  out.push('<h2>D1 Team</h2>');
  const people = d.d1Team?.length ? d.d1Team : [];
  out.push(people.length ? `<ul>${people.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : missing('Name the team in the 8D card on the complaint.'));

  out.push('<h2>D2 Problem description</h2>');
  out.push(d.d2Problem ? d.d2Problem.split('\n').map((l) => `<p>${esc(l)}</p>`).join('') : missing('Draft the D2 from the facts in the 8D card.'));

  out.push('<h2>D3 Containment</h2>');
  if (a.exposure) {
    const x = a.exposure;
    out.push(`<p><strong>${x.suspects.length} suspect lots, ${n(x.totals.atRisk)} pcs at risk</strong>: ${n(x.totals.warehouse)} in our warehouse, ${n(x.totals.inTransit)} in transit, ${n(x.totals.delivered)} delivered.</p>`);
    out.push(table(['Lot', 'Part', 'Pcs', 'Made', 'Why suspect'], x.suspects.map((s) => [s.reasons.includes('reported') ? `<strong>${esc(s.lot.lotNo)}</strong>` : esc(s.lot.lotNo), esc(s.lot.partNo), n(s.lot.qty), esc(`${fmtInstant(s.lot.producedAt, tz)}, ${s.lot.line}`), esc(reasonText(s, w.policy?.windowHours ?? 48))])));
  }
  if (i.tasks.length) out.push(table(['Action', 'Task', 'State'], i.tasks.map((t) => [esc(t.title), link(t.key), t.done ? status('Done', 'Green') : status('Open', 'Yellow')])));
  if (i.sorts.length) {
    const s = sortSummary(i.sorts);
    out.push(`<p><strong>Sort results:</strong> ${n(s.inspected)} inspected, ${n(s.rejected)} rejected (${s.rejectRatePct}%).</p>`);
  }
  if (a.lineStop && a.lineStop.state !== 'unknown') out.push(panel(a.lineStop.state === 'safe' ? 'tip' : 'warning', `<p><strong>Line-stop countdown:</strong> ${esc(a.lineStop.headline)}</p>`));
  out.push(d.d3Containment?.verifiedAt ? `<p>${status('Verified', 'Green')} Containment verified ${esc(fmtInstant(d.d3Containment.verifiedAt, tz))}.</p>` : missing('Record the sort results to verify containment.'));

  out.push('<h2>D4 Root cause</h2>');
  out.push(d.d4RootCause?.occurrence ? `<p><strong>Why it was made:</strong> ${esc(d.d4RootCause.occurrence)}</p>` : missing('Occurrence root cause (why it was made).'));
  out.push(d.d4RootCause?.escape ? `<p><strong>Why it was not detected:</strong> ${esc(d.d4RootCause.escape)}</p>` : missing('Escape root cause (why it was not detected).'));
  if (d.d4RootCause?.occurrence) out.push(d.d4RootCause.verified ? `<p>${status('Verified', 'Green')} Root cause turned on and off.</p>` : missing('Verify the root cause (turn it on and off).'));

  out.push('<h2>D5 Permanent corrective actions</h2>');
  out.push(d.d5Actions ? `<p>${esc(d.d5Actions)}</p>` : missing('Choose the permanent corrective actions.'));
  out.push('<h2>D6 Implemented and verified</h2>');
  out.push(d.d6Implemented?.at ? `<p>Implemented ${esc(fmtInstant(d.d6Implemented.at, tz))}.${d.d6Implemented.evidence ? ` Evidence: ${esc(d.d6Implemented.evidence)}` : ''} ${d.d6Implemented.verifiedEffective ? status('Effective', 'Green') : status('Effectiveness not verified', 'Yellow')}</p>` : missing('Implement the corrective actions and verify they work.'));
  out.push('<h2>D7 Prevent recurrence</h2>');
  out.push(`<p>PFMEA ${d.d7Prevent?.pfmeaUpdated ? status('Updated', 'Green') : status('Not updated', 'Grey')} Control plan ${d.d7Prevent?.controlPlanUpdated ? status('Updated', 'Green') : status('Not updated', 'Grey')}</p>`);
  if (d.d7Prevent?.lessonsLearned) out.push(`<p><strong>Lessons learned:</strong> ${esc(d.d7Prevent.lessonsLearned)}</p>`);
  if (a.recurrence?.afterClosure.length) out.push(panel('warning', `<p><strong>This defect came back after a closed 8D</strong> (${esc(a.recurrence.afterClosure.map((r) => r.issueKey ?? r.id).join(', '))}). Check why the earlier corrective action did not hold.</p>`));
  out.push('<h2>D8 Closure</h2>');
  out.push(d.d8ClosedAt ? `<p>${status('Closed', 'Green')} ${esc(fmtInstant(d.d8ClosedAt, tz))}</p>` : gate.ok ? `<p>${status('Ready to close', 'Blue')} Every gate item is done.</p>` : `<p>Still open before closure:</p><ul>${gate.missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);

  if (a.cost && (a.cost.committed || a.cost.atRisk)) {
    out.push('<h2>Cost of poor quality</h2>');
    out.push(table(['Item', 'Amount', 'Basis'], a.cost.lines.map((l) => [esc(l.label + (l.kind === 'risk' ? ' (at risk)' : '')), esc(money(l.amount, a.cost!.currency)), esc(l.basis)])));
  }
  out.push(`<p><em>Generated by Nexura${i.supplier ? ` for ${esc(i.supplier)}` : ''} from facts only: no AI, no estimates.</em></p>`);
  return out.join('\n');
}
