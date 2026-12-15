/**
 * The work behind each containment task, drafted from facts: the customer's containment reply,
 * the carrier hold request, the sort instruction, the mill-certificate request and so on.
 * The Nexura agent (or a person) reviews a draft; nothing leaves Jira until a person approves.
 * Every number comes from the analysis, so `unknownNumbers` can reject an edited draft that
 * introduces a figure the register does not hold.
 */
import type { ActionItem } from './actions.js';
import type { EscapeAnalysis, QualityWorld } from './analyze.js';
import { formatDuration } from './clocks.js';
import { DEFECT_LABEL } from './defects.js';
import { fmtInstant } from './notes.js';

export type DraftChannel = 'customer_reply' | 'internal';

export interface StepDraft {
  /** Who the message is for, in words. */
  to: string;
  channel: DraftChannel;
  subject: string;
  /** Paragraphs; lines starting with "- " are list items. */
  body: string[];
  /** What happens on approval, in words. */
  onApprove: string;
}

const n = (x: number) => x.toLocaleString('en-GB');
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export function containmentDraft(action: Pick<ActionItem, 'kind' | 'key' | 'title' | 'detail' | 'qty' | 'location' | 'dueAt'>, a: EscapeAnalysis, w: QualityWorld, opts: { supplier?: string; complaintKey?: string } = {}): StepDraft {
  const tz = w.calendar.timeZone;
  const e = a.escape;
  const supplier = opts.supplier ?? 'our quality team';
  const ref = opts.complaintKey ? ` (${opts.complaintKey})` : '';
  const cust = e ? w.customers.find((c) => c.id === e.customerId) : undefined;
  const part = e ? w.parts.find((p) => p.partNo === e.partNo) : undefined;
  const cpn = e && part?.customerPartNos?.[e.customerId];
  const partText = part ? `${part.partNo} ${part.name}${cpn ? ` (your ${cpn})` : ''}` : e?.partNo ?? 'the part';
  const defect = e ? DEFECT_LABEL[e.defect].toLowerCase() : 'the defect';
  const containDue = a.clocks.find((c) => c.key === 'containment');
  const interimDue = a.clocks.find((c) => c.key === 'interim');
  const ex = a.exposure;
  const suspects = ex?.suspects.map((s) => s.lot.lotNo) ?? e?.lotNos ?? [];
  const ls = a.lineStop && a.lineStop.state !== 'unknown' ? a.lineStop : null;
  const sortOpt = ls?.options.find((o) => o.key === 'sort');
  const due = action.dueAt ? fmtInstant(action.dueAt, tz) : containDue ? fmtInstant(containDue.dueAt, tz) : null;

  switch (action.kind) {
    case 'acknowledge': {
      if (action.key === 'safety-escalation') {
        return {
          to: 'Plant quality manager', channel: 'internal',
          subject: `Safety escalation: ${defect} on ${partText}${ref}`,
          body: [
            `${cust?.name ?? 'The customer'} reports ${e?.defectQty !== undefined ? `${n(e.defectQty)} pcs with ` : ''}${defect} on ${partText}, a part with a safety characteristic.`,
            `${suspects.length} suspect lots (${list(suspects)}), ${n(ex?.totals.atRisk ?? 0)} pcs at risk. Containment is due ${due ?? 'within the customer deadline'}.`,
            'Please confirm the safety escalation procedure is started and name the containment owner.',
          ],
          onApprove: 'Posted on the task as the escalation record, and the task is closed.',
        };
      }
      const lines: string[] = [];
      if (ex) {
        for (const s of ex.warehouse) lines.push(`- ${n(s.qty)} pcs of lot ${s.lotNo} quarantined at ${s.location}.`);
        for (const s of ex.inTransit) lines.push(`- Shipment ${s.asn} (${n(s.qty)} pcs of lot ${s.lotNo}) to ${s.plant}: we are asking the carrier to hold it.`);
        for (const p of ex.byPlant) lines.push(`- ${n(p.qty)} delivered pcs at ${p.plant} (lots ${list(p.lotNos)}): we are arranging a 100% sort${sortOpt ? `, with checked parts available from ${fmtInstant(sortOpt.readyAt, tz)}` : ''}.`);
      }
      const ask = a.lineStop?.state === 'unknown' && a.questions.includes(a.lineStop.question ?? '') ? a.lineStop.question : undefined;
      if (ls && ls.best && ls.runoutAt) lines.push(`- Supply to your line: ${ls.best.label.toLowerCase()} by ${fmtInstant(ls.best.readyAt, tz)}, before your good stock runs out (${fmtInstant(ls.runoutAt, tz)}).`);
      return {
        to: `${cust?.name ?? 'Customer'} supplier quality`, channel: 'customer_reply',
        subject: `Containment plan: ${defect} on ${partText}${ref}`,
        body: [
          `Thank you for reporting the ${defect} on ${partText}${e?.lotNos.length ? `, lot ${list(e.lotNos)}` : ''}.`,
          ex ? `We treat ${suspects.length} lots as suspect (${list(suspects)}), ${n(ex.totals.atRisk)} pcs in total, and are containing them now:` : 'We are tracing the affected lots and will send the containment scope shortly.',
          ...lines,
          ...(ask ? [`To protect your line, please reply with one detail: ${ask.charAt(0).toLowerCase()}${ask.slice(1)} We will plan the sort and replacement parts around it.`] : []),
          `We will confirm containment with the sort results by ${containDue ? fmtInstant(containDue.dueAt, tz) : 'your deadline'}${interimDue ? ` and send the interim 8D by ${fmtInstant(interimDue.dueAt, tz)}` : ''}.`,
          `Regards, ${supplier}`,
        ],
        onApprove: 'Sent to the customer as a reply on the complaint (they get it by email), and the task is closed.',
      };
    }
    case 'quarantine':
      return {
        to: `Warehouse team, ${action.location ?? 'our warehouse'}`, channel: 'internal',
        subject: `Quarantine ${action.qty !== undefined ? `${n(action.qty)} pcs` : 'stock'}: ${action.title.replace(/^Quarantine\s+/i, '')}`,
        body: [
          `Move ${action.qty !== undefined ? `all ${n(action.qty)} pcs` : 'the stock'} to the hold area now, tag every box SUSPECT - ${opts.complaintKey ?? 'quality escape'}, and block the lot for picking.`,
          `Reason: ${defect} reported by ${cust?.name ?? 'the customer'} on ${partText}.`,
          'Reply with the count moved and a photo of the tagged boxes.',
        ],
        onApprove: 'Issued on the task as the instruction, and the task is closed.',
      };
    case 'intercept': {
      const on = ex?.inTransit.filter((x) => action.key === `intercept:${x.asn}`) ?? [];
      const s = on[0];
      const load = on.map((x) => `${n(x.qty)} pcs of lot ${x.lotNo} (${w.lots.find((l) => l.lotNo === x.lotNo)?.partNo ?? partText})`);
      return {
        to: 'Logistics / carrier', channel: 'internal',
        subject: `Hold shipment ${s?.asn ?? ''}`.trim(),
        body: [
          s ? `Please stop shipment ${s.asn}: ${list(load)}, on its way to ${s.plant}${s.eta ? ` (ETA ${fmtInstant(s.eta, tz)})` : ''}.` : action.detail,
          'Hold it at the nearest depot or bring it back to us. Do not deliver it to the customer.',
          'If it has already been delivered, tell us at once so the boxes are added to the sort at the plant.',
        ],
        onApprove: 'Issued on the task as the hold request, and the task is closed.',
      };
    }
    case 'sort_at_customer': {
      const p = ex?.byPlant.find((x) => action.key === `sort:${x.customerId}:${x.plant}`);
      const crewBy = sortOpt ? fmtInstant(new Date(Date.parse(sortOpt.readyAt) - 3_600_000).toISOString(), tz) : due;
      return {
        to: 'Third-party sort provider', channel: 'internal',
        subject: `100% sort at ${cust?.name ?? ''} ${p?.plant ?? ''}: ${partText}`.replace(/\s+/g, ' '),
        body: [
          `Scope: ${p ? `${n(p.qty)} pcs of ${partText}, lots ${list(p.lotNos)} (shipments ${list(p.asns)})` : action.detail}.`,
          `Defect to find: ${defect}${a.parsed.defectEvidence ? ` ("${a.parsed.defectEvidence}")` : ''}. Reject any part with the defect; keep rejects separate and labelled by lot.`,
          `Crew on site by ${crewBy ?? 'as soon as possible'}${ls?.crews && ls.crews > 1 ? `, ${ls.crews} crews (the line uses about ${n(Math.round(ls.usagePerHour ?? 0))} pcs per hour)` : ''}.${ls?.runoutAt ? ` Their good stock runs out ${fmtInstant(ls.runoutAt, tz)}: checked parts must reach the line before then.` : ''}`,
          'Report inspected, rejected and released counts per lot at the end of each shift.',
        ],
        onApprove: 'Issued on the task as the sort instruction, and the task is closed.',
      };
    }
    case 'hold_material':
      return {
        to: 'Purchasing / raw-material supplier', channel: 'internal',
        subject: action.title,
        body: [
          `${action.title}. ${action.detail}`,
          'Please send the mill certificate (chemistry and mechanical properties) and keep the remaining material on hold until our test result is back.',
        ],
        onApprove: 'Issued on the task as the request, and the task is closed.',
      };
    case 'line_check':
      return {
        to: 'Production supervisor', channel: 'internal',
        subject: action.title,
        body: [
          `Before the next run of ${partText}:`,
          '- Inspect the tool for wear or damage at the area of the defect.',
          '- First-off approval by quality.',
          '- 100% check of the next 200 pcs; record the count and any rejects.',
          'This sets the clean point: parts after it are not suspect.',
        ],
        onApprove: 'Issued on the task as the checklist, and the task is closed.',
      };
    case 'controlled_shipping_prep':
      return {
        to: 'Quality engineering', channel: 'internal',
        subject: 'Controlled shipping (CS1) readiness',
        body: [
          action.detail,
          '- A 100% inspection station before shipping, with a trained inspector per shift.',
          '- A reaction plan and a daily report of inspected and rejected counts.',
          '- Exit criteria: the customer\'s required run of clean shipments.',
        ],
        onApprove: 'Issued on the task as the readiness plan, and the task is closed.',
      };
    default:
      return { to: 'Containment owner', channel: 'internal', subject: action.title, body: [action.detail], onApprove: 'Posted on the task, and the task is closed.' };
  }
}

export const draftText = (d: StepDraft) => [`To: ${d.to}`, `Subject: ${d.subject}`, '', ...d.body].join('\n');

/** Numbers in `edited` that appear nowhere in the facts: a reviewer must not invent figures. */
export function unknownNumbers(edited: string, facts: string): string[] {
  const grab = (s: string) => (s.match(/\d[\d,.:]*\d|\d/g) ?? []).map((x) => x.replace(/,/g, '').replace(/[.:]$/, ''));
  const known = new Set(grab(facts));
  return [...new Set(grab(edited).filter((x) => !known.has(x)))];
}

/** "2 h 10 min" left before a deadline, for the crew view. */
export const timeLeft = (iso: string, now: number) => (Date.parse(iso) > now ? `${formatDuration(Date.parse(iso) - now)} left` : `overdue by ${formatDuration(now - Date.parse(iso))}`);
