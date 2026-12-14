/**
 * What Nexura writes on a quality-escape request, as ADF. Every sentence comes from
 * computed facts (analysis), never from a model.
 */
import { doc, em, link, ol, p, panel, strong, t, ul, type AdfInline } from '../adfkit.js';
import type { EscapeAnalysis, QualityWorld } from './analyze.js';
import { formatDuration, type ClockStatus } from './clocks.js';
import { DEFECT_LABEL } from './defects.js';
import { money } from './cost.js';
import type { SuspectLot } from './trace.js';

const n = (x: number) => x.toLocaleString('en-GB');

/** "Wed 3 Dec, 13:00" in the plant timezone. */
export function fmtInstant(isoStr: string, timeZone: string): string {
  const d = new Date(isoStr);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (k: string) => parts.find((x) => x.type === k)?.value ?? '';
  return `${g('weekday')} ${g('day')} ${g('month')}, ${g('hour')}:${g('minute')}`;
}

const CLOCK_WORD: Record<ClockStatus['state'], string> = { met: 'met', met_late: 'met late', open: 'left', due_soon: 'left: due soon', overdue: 'OVERDUE' };

export function clockLine(c: ClockStatus, timeZone: string): AdfInline[] {
  const when = fmtInstant(c.dueAt, timeZone);
  if (c.state === 'met' || c.state === 'met_late') return [strong(`${c.label} (${c.discipline})`), t(` — ${CLOCK_WORD[c.state]} on ${fmtInstant(c.doneAt!, timeZone)} (due ${when})`)];
  if (c.state === 'overdue') return [strong(`${c.label} (${c.discipline})`), t(` — due ${when}: `), strong(`OVERDUE by ${formatDuration(-c.remainingMs)}`), t(` · rule: ${c.rule}`)];
  return [strong(`${c.label} (${c.discipline})`), t(` — due ${when}: ${formatDuration(c.remainingMs)} ${CLOCK_WORD[c.state]} · rule: ${c.rule}`)];
}

export function reasonText(s: SuspectLot, windowHours: number): string {
  const r: string[] = [];
  if (s.reasons.includes('reported')) r.push('reported by the customer');
  if (s.reasons.includes('same_material')) r.push(`same raw material ${s.viaMaterial?.join(', ')}`);
  if (s.reasons.includes('same_line_window')) r.push(`same line and tool within ${windowHours} h`);
  return r.join('; ');
}

export interface BriefLinks { site?: string | null; nexura?: string | null; tasks?: { key: string; title: string }[] }

export function escapeBriefNote(a: EscapeAnalysis, world: QualityWorld, links: BriefLinks = {}) {
  const tz = world.calendar.timeZone;
  if (!a.escape) {
    return doc(panel('warning',
      p(strong('Possible quality complaint'), t(' • by Nexura')),
      p(t('Nexura could not match this request to a part and customer in the traceability register yet. To scope containment, it still needs:')),
      ul(...a.questions.map((q) => [t(q)])),
      p(t('Edit the request (or reply with the details) and Nexura will re-run the analysis.')),
    ));
  }
  const e = a.escape;
  const part = world.parts.find((x) => x.partNo === e.partNo);
  const cust = world.customers.find((c) => c.id === e.customerId);
  const cpn = part?.customerPartNos?.[e.customerId];
  const windowHours = (world.policy?.windowHours ?? 48);
  const blocks = [];

  blocks.push(p(strong('Quality escape brief'), t(' • by Nexura')));
  blocks.push(p(
    strong(cust?.name ?? e.customerId), t(e.plant ? ` · ${e.plant}` : ''), t(' · '),
    strong(`${e.partNo}${part ? ` ${part.name}` : ''}`), t(cpn ? ` (their ${cpn})` : ''), t(' · '),
    t(DEFECT_LABEL[e.defect]), t(e.defectQty !== undefined ? ` · ${n(e.defectQty)} pcs reported` : ''),
    t(e.lotNos.length ? ` · lot ${e.lotNos.join(', ')}` : ''),
  ));
  const flags = [a.parsed.safety && 'Safety-related part', a.parsed.lineStop && 'Customer line stop', a.parsed.controlledShippingThreat && 'Controlled-shipping threat', a.recurrence?.afterClosure.length && 'Repeat after a closed 8D'].filter(Boolean) as string[];
  if (flags.length) blocks.push(p(strong('⚠ '), strong(flags.join(' · '))));

  if (a.labels.length) {
    const lines = a.labels.filter((l) => l.facts.lotNo || l.facts.partNo).map((l) => [t(`${l.file}: `), strong([l.facts.partNo && `part ${l.facts.partNo}`, l.facts.lotNo && `lot ${l.facts.lotNo}`, l.facts.qty !== undefined && `${l.facts.qty} pcs per box`, l.facts.supplier && `supplier ${l.facts.supplier}`].filter(Boolean).join(' · ')), t(' (read from the label barcode)')]);
    if (lines.length) { blocks.push(p(strong('From the label photos'))); blocks.push(ul(...lines)); }
    for (const m of a.labelCheck.mismatches) blocks.push(p(strong('⚠ Label and email disagree: '), t(m)));
  }

  if (a.exposure) {
    const x = a.exposure;
    blocks.push(p(strong('Containment scope')));
    blocks.push(p(t(`${x.suspects.length} suspect lots, `), strong(`${n(x.totals.atRisk)} pcs at risk`), t(`: ${n(x.totals.warehouse)} in our warehouse · ${n(x.totals.inTransit)} in transit (${x.inTransit.length} shipments) · ${n(x.totals.delivered)} delivered to ${x.byPlant.length} customer plant${x.byPlant.length === 1 ? '' : 's'}.`)));
    blocks.push(ul(...x.suspects.map((s) => [strong(s.lot.lotNo), t(` ${s.lot.partNo} · ${n(s.lot.qty)} pcs · made ${fmtInstant(s.lot.producedAt, tz)} on ${s.lot.line} — ${reasonText(s, windowHours)}`)])));
  } else if (!e.lotNos.length) {
    blocks.push(p(strong('Containment scope'), t(': no lot number yet — ask the customer for the label (lot / batch) so Nexura can trace it.')));
  }

  if (a.lineStop && a.lineStop.state !== 'unknown') {
    const ls = a.lineStop;
    blocks.push(p(strong('Line-stop countdown')));
    blocks.push(p(strong(ls.headline), t(` Good parts run out ${fmtInstant(ls.runoutAt!, tz)}. ${ls.basis ?? ''}`)));
    blocks.push(ul(...ls.options.map((o) => [strong(`${o.label}: ${fmtInstant(o.readyAt, tz)}`), t(` — ${o.detail}`)]), ...ls.advice.map((x) => [strong('→ '), t(x)])));
  }

  if (a.cost && (a.cost.committed || a.cost.atRisk)) {
    blocks.push(p(strong('Cost of poor quality: '), t(a.cost.headline)));
    blocks.push(ul(...a.cost.lines.map((l) => [strong(`${money(l.amount, a.cost!.currency)} ${l.label}`), t(` — ${l.basis}${l.kind === 'risk' ? ' (at risk)' : ''}`)])));
  }

  if (a.clocks.length) {
    blocks.push(p(strong(`Customer clocks (${cust?.name ?? 'customer'} requirements)`)));
    blocks.push(ul(...a.clocks.map((c) => clockLine(c, tz))));
  }

  if (a.scorecard && a.scorecard.shipped > 0) {
    const s = a.scorecard;
    const moved = s.bandBefore !== s.bandAfter;
    blocks.push(p(strong('Scorecard'), t(`: ${cust?.name ?? ''} PPM over ${s.windowDays} days goes from ${s.ppmBefore} to `), strong(String(s.ppmAfter)), t(moved ? ' — ' : ` (${s.bandAfter})`), ...(moved ? [strong(`${s.bandBefore} → ${s.bandAfter}`)] : []), t(s.rejectsToNextBand !== null ? `. ${n(s.rejectsToNextBand)} more rejects would move it to the next band.` : '.')));
  }

  if (a.recurrence && (a.recurrence.samePartDefect.length || a.recurrence.sameLine.length)) {
    const items: AdfInline[][] = [];
    for (const r of a.recurrence.samePartDefect) {
      const closed = r.closedAt ? `; its 8D was closed ${fmtInstant(r.closedAt, tz).split(',')[0]} — the corrective action did not hold` : '; its 8D is still open';
      items.push([t(`Same defect on ${r.partNo} reported ${fmtInstant(r.reportedAt, tz).split(',')[0]} (${r.issueKey ?? r.id}, ${r.defectQty ?? '?'} pcs)${closed}.`)]);
    }
    const otherLine = a.recurrence.sameLine.filter((r) => !a.recurrence!.samePartDefect.includes(r));
    if (otherLine.length) items.push([t(`${otherLine.length} other escape${otherLine.length === 1 ? '' : 's'} from ${e.line} in the last ${a.recurrence.lookbackDays} days (${otherLine.map((r) => `${r.partNo} ${DEFECT_LABEL[r.defect].toLowerCase()}`).join(', ')}).`)]);
    blocks.push(p(strong('History')));
    blocks.push(ul(...items));
  }

  if (a.actions.length) {
    blocks.push(p(strong('Immediate actions')));
    const taskKey = (title: string) => links.tasks?.find((x) => x.title === title)?.key;
    blocks.push(ol(...a.actions.map((x) => {
      const k = taskKey(x.title);
      return [...(k && links.site ? [link(k, `${links.site}/browse/${k}`), t(' ')] : []), strong(x.title), t(` — ${x.detail}`)];
    })));
  }

  if (a.questions.length) {
    blocks.push(p(strong('Still to confirm with the customer')));
    blocks.push(ul(...a.questions.map((q) => [t(q)])));
  }

  blocks.push(p(em('Computed by Nexura from the traceability register: no estimates, no AI. '), ...(links.nexura ? [link('Open in Nexura', links.nexura)] : [])));
  const severe = a.parsed.safety || a.clocks.some((c) => c.state === 'overdue') || (a.recurrence?.afterClosure.length ?? 0) > 0;
  return doc(panel(severe ? 'error' : 'warning', ...blocks));
}

/** Clock alert on the request: due soon / overdue. */
export function clockAlertNote(c: ClockStatus, customerName: string, timeZone: string) {
  const overdue = c.state === 'overdue';
  return doc(panel(overdue ? 'error' : 'warning',
    p(strong(overdue ? `${c.label} is overdue` : `${c.label} is due soon`), t(' • by Nexura')),
    p(...clockLine(c, timeZone)),
    p(t(overdue
      ? `${customerName}'s requirement has been missed. Tell the customer now, with what is done and a new committed time, before they escalate.`
      : `Confirm the status with the owner of each containment task, or tell ${customerName} early if it will be late.`)),
  ));
}

const STATE_WORD: Record<string, string> = { safe: 'covered', tight: 'tight', miss: 'will stop', stopped: 'stopped', unknown: 'unknown' };

/**
 * Internal note after Nexura reads a customer's email reply with stock figures: what they said,
 * the new countdown, and what changed since the last one.
 */
export function supplyReplyNote(args: { customer: string; evidence: string[]; before: EscapeAnalysis['lineStop']; after: NonNullable<EscapeAnalysis['lineStop']>; timeZone: string; now: string }) {
  const { after: ls, before } = args;
  const nowMs = Date.parse(args.now);
  const lines: AdfInline[][] = [];
  if (ls.runoutAt) lines.push([strong('Runs out: '), t(`${fmtInstant(ls.runoutAt, args.timeZone)}${Date.parse(ls.runoutAt) > nowMs ? ` (in ${formatDuration(Date.parse(ls.runoutAt) - nowMs)})` : ''}`)]);
  if (ls.best) lines.push([strong('Fastest good parts: '), t(`${ls.best.label.toLowerCase()}, ${fmtInstant(ls.best.readyAt, args.timeZone)}`)]);
  if (before && before.state !== ls.state) lines.push([strong('Changed: '), t(`${STATE_WORD[before.state]} → ${STATE_WORD[ls.state]}`)]);
  const kind = ls.state === 'safe' ? 'success' : ls.state === 'tight' ? 'warning' : ls.state === 'unknown' ? 'info' : 'error';
  return doc(
    panel(kind,
      p(strong('Line-stop countdown updated'), t(` from ${args.customer}'s reply: "${args.evidence.join('", "')}"`)),
      p(t(ls.headline)),
      ul(...lines),
      ...ls.advice.map((x) => p(t(x))),
    ),
    p(em('Nexura read the figures from the reply; the countdown, the customer portal and the containment drafts now use them.')),
  );
}
