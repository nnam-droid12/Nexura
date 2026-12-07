/**
 * Rovo actions for quality escapes (also exposed as MCP tools).
 * Every number is computed by @nexura/core from the traceability register: the agent explains,
 * it never estimates. Escapes are only returned for tickets the invoking user can see.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  DEFECT_LABEL,
  DEFAULT_SUSPECT_POLICY,
  band,
  money,
  pastEscapeCost,
  escapeClocks,
  exposure,
  fmtInstant,
  formatDuration,
  reasonText,
  recurrence,
  scorecardImpact,
  sortSummary,
  suspectLots,
  type DefectCode,
  type QualityWorld,
} from '@nexura/core';
import { listEscapes, loadWorld } from './db/quality';
import { escapeView, taskStatuses } from './resolvers/quality';
import { approveDraft, buildDraft, getDraft, submitDraft } from './service/crew';
import { draftText } from '@nexura/core';
import { currentAnalysis, worldConfig } from './service/escape';
import { noteLinks } from './service/speak';
import { ensureSchema } from './service/schema-guard';
import { getSettings } from './settings';
import { goalContext } from './service/goals';

type Payload = Record<string, unknown> & { context?: { cloudId?: string; jira?: { issueKey?: string } } };
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
const n = (x: number) => x.toLocaleString('en-GB');
const isJiraKey = (k: string) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k);

async function site(): Promise<string> {
  return ((await kvs.get('nexura:site-url')) as string | undefined) ?? '';
}

async function canSee(keys: string[]): Promise<Set<string>> {
  const ok = new Set<string>();
  const real = [...new Set(keys.filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k)))];
  for (let i = 0; i < real.length; i += 50) {
    const jql = `key in (${real.slice(i, i + 50).join(',')})`;
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=key&maxResults=50`);
    if (res.status !== 200) continue;
    for (const it of ((await res.json()) as { issues?: { key: string }[] }).issues ?? []) ok.add(it.key);
  }
  return ok;
}

async function world(): Promise<QualityWorld> {
  await ensureSchema();
  return loadWorld(worldConfig((await getSettings()).quality));
}

const findCustomer = (w: QualityWorld, name?: string) => {
  if (!name) return undefined;
  const q = name.toLowerCase();
  return w.customers.find((c) => c.id === q || c.name.toLowerCase() === q || c.name.toLowerCase().includes(q) || (c.aliases ?? []).some((a) => a.toLowerCase() === q));
};

/** escape-brief: everything about one quality escape. */
export async function escapeBriefAction(payload: Payload) {
  const issueKey = str(payload.issueKey) ?? payload.context?.jira?.issueKey;
  if (!issueKey) return { error: 'Which complaint? Give the request key, e.g. KCQ-1.' };
  if (!(await canSee([issueKey])).has(issueKey)) return { error: `You cannot see ${issueKey}, or it does not exist.` };
  const cur = await currentAnalysis(issueKey);
  if (!cur) return { error: `${issueKey} is not a tracked quality escape.` };
  const live = await taskStatuses(cur.record.tasks.map((t) => t.key));
  const v = escapeView(cur.record, cur.analysis, cur.world, live);
  const base = await site();
  return {
    escape: {
      ticket: issueKey, ticketUrl: base ? `${base}/browse/${issueKey}` : undefined,
      customer: v.customer, plant: v.plant, part: v.part, defect: v.defect, reportedQty: v.defectQty, lots: v.lots, reported: v.reportedLabel, stage: v.stage, flags: v.flags,
    },
    clocks: v.clocks.map((c) => ({ milestone: `${c.label} (${c.discipline})`, due: c.dueLabel, status: c.state, remaining: c.remaining, rule: c.rule })),
    containmentScope: v.exposure ? {
      piecesAtRisk: v.exposure.totals.atRisk, inOurWarehouse: v.exposure.totals.warehouse, inTransit: v.exposure.totals.inTransit, delivered: v.exposure.totals.delivered,
      suspectLots: v.exposure.suspects.map((s) => ({ lot: s.lotNo, part: s.partNo, pcs: s.qty, made: s.made, why: s.why })),
      shipmentsInTransit: v.exposure.inTransit, deliveredByPlant: v.exposure.byPlant, stock: v.exposure.warehouse,
    } : null,
    costOfPoorQuality: v.cost ? { summary: v.cost.headline, soFar: v.cost.committed, atRisk: v.cost.atRisk, items: v.cost.lines.map((l) => ({ item: l.label, amount: l.amount, basis: l.basis, onlyIfThingsGoWrong: l.risk })), ratesNotSet: v.cost.missing } : null,
    lineStopCountdown: v.lineStop ? {
      verdict: v.lineStop.headline, state: v.lineStop.state, goodPartsRunOut: v.lineStop.runoutLabel, runOutIn: v.lineStop.runoutIn,
      waysToGetGoodPartsThere: v.lineStop.options.map((o) => ({ how: o.label, readyAtPlant: o.ready, inTime: o.inTime, detail: o.detail, fastest: o.best })),
      advice: v.lineStop.advice, basis: v.lineStop.basis, askTheCustomer: v.lineStop.question,
    } : null,
    scorecard: v.scorecard ? { window: `${v.scorecard.windowDays} days`, ppmBefore: v.scorecard.ppmBefore, bandBefore: v.scorecard.bandBefore, ppmAfter: v.scorecard.ppmAfter, bandAfter: v.scorecard.bandAfter, moreRejectsToNextBand: v.scorecard.rejectsToNextBand } : null,
    history: v.recurrence.map((r) => ({ ...(isJiraKey(r.id) ? { ticket: r.id } : { reference: `${r.id} (8D record from before Nexura; not a Jira ticket, do not link it)` }), reported: r.when, pcs: r.qty, eightDClosed: r.closed, verdict: r.closed ? 'came back after the 8D was closed: corrective action not effective' : '8D still open' })),
    actions: v.actions.map((a) => ({ action: a.title, task: a.taskKey, taskStatus: a.status ?? (a.taskKey ? 'unknown' : 'no task'), done: a.done, taskUrl: a.taskKey && base ? `${base}/browse/${a.taskKey}` : undefined })),
    stillToConfirm: v.questions,
    d2Draft: v.d2,
    note: 'All figures are computed by Nexura from the traceability register. Quote them exactly; do not estimate.',
  };
}

/** trace-lot: what is suspect if this lot is bad, and where those parts are now. No complaint needed. */
export async function traceLotAction(payload: Payload) {
  const lotNo = str(payload.lot);
  if (!lotNo) return { error: 'Which lot? e.g. L2611.' };
  const w = await world();
  const lot = w.lots.find((l) => l.lotNo.toLowerCase() === lotNo.toLowerCase());
  if (!lot) return { error: `Lot ${lotNo} is not in the traceability register.`, knownLots: w.lots.slice(0, 20).map((l) => l.lotNo) };
  const windowHours = num(payload.windowHours) ?? w.policy?.windowHours ?? DEFAULT_SUSPECT_POLICY.windowHours;
  const suspects = suspectLots([lot.lotNo], w.lots, { windowHours, includeMaterial: true });
  const ex = exposure(suspects, w.shipments, w.stock);
  const tz = w.calendar.timeZone;
  const cname = (id: string) => w.customers.find((c) => c.id === id)?.name ?? id;
  return {
    lot: { lot: lot.lotNo, part: lot.partNo, line: lot.line, tool: lot.tool, made: fmtInstant(lot.producedAt, tz), pcs: lot.qty, rawMaterial: lot.materialLots },
    rule: `Suspect = same raw material (any part) or same part on the same line and tool within ±${windowHours} h.`,
    suspectLots: suspects.map((s) => ({ lot: s.lot.lotNo, part: s.lot.partNo, pcs: s.lot.qty, made: fmtInstant(s.lot.producedAt, tz), why: reasonText(s, windowHours) })),
    piecesAtRisk: ex.totals.atRisk,
    where: {
      ourWarehouse: ex.warehouse.map((s) => ({ location: s.location, lot: s.lotNo, pcs: s.qty })),
      inTransit: ex.inTransit.map((s) => ({ shipment: s.asn, lot: s.lotNo, pcs: s.qty, to: `${cname(s.customerId)} ${s.plant}`, eta: s.eta ? fmtInstant(s.eta, tz) : null })),
      deliveredByPlant: ex.byPlant.map((p) => ({ plant: `${cname(p.customerId)} ${p.plant}`, pcs: p.qty, shipments: p.asns })),
    },
    customersAffected: ex.customerIds.map(cname),
  };
}

/** open-escapes: open quality escapes with their most urgent clock. */
export async function openEscapesAction(payload: Payload) {
  const w = await world();
  const cust = findCustomer(w, str(payload.customer));
  const records = (await listEscapes(500)).filter((r) => r.text && r.stage !== 'closed' && (!cust || r.escape.customerId === cust.id));
  const visible = await canSee(records.map((r) => r.escape.issueKey ?? ''));
  const base = await site();
  const now = new Date();
  const rows = records.filter((r) => visible.has(r.escape.issueKey ?? '')).map((r) => {
    const c = w.customers.find((x) => x.id === r.escape.customerId);
    const clocks = c ? escapeClocks(r.escape, c.csr, w.calendar, now) : [];
    const next = clocks.filter((k) => !k.doneAt).sort((a, b) => a.remainingMs - b.remainingMs)[0];
    return {
      ticket: r.escape.issueKey, ticketUrl: base ? `${base}/browse/${r.escape.issueKey}` : undefined,
      customer: c?.name ?? null, plant: r.escape.plant ?? null, part: r.escape.partNo, defect: DEFECT_LABEL[r.escape.defect], pcs: r.escape.defectQty ?? null, stage: r.stage,
      nextClock: next ? { milestone: next.label, due: fmtInstant(next.dueAt, w.calendar.timeZone), status: next.state, remaining: next.state === 'overdue' ? `overdue by ${formatDuration(-next.remainingMs)}` : `${formatDuration(next.remainingMs)} left` } : null,
      _ms: next?.remainingMs ?? Number.MAX_SAFE_INTEGER,
    };
  }).sort((a, b) => a._ms - b._ms).map(({ _ms, ...x }) => x);
  return { openEscapes: rows, count: rows.length, overdue: rows.filter((r) => r.nextClock?.status === 'overdue').length };
}

/** customer-scorecard: a customer's PPM, band and what drives it. */
export async function scorecardAction(payload: Payload) {
  const w = await world();
  const c = findCustomer(w, str(payload.customer)) ?? (w.customers.length === 1 ? w.customers[0] : undefined);
  if (!c) return { error: 'Which customer?', customers: w.customers.map((x) => x.name) };
  const now = new Date();
  const s = scorecardImpact({ customerId: c.id, csr: c.csr, shipments: w.shipments, escapes: w.escapes, now });
  const from = now.getTime() - c.csr.ppmWindowDays * 86_400_000;
  const inWindow = w.escapes.filter((e) => e.customerId === c.id && Date.parse(e.reportedAt) >= from);
  const byDefect: Record<string, number> = {};
  for (const e of inWindow) byDefect[DEFECT_LABEL[e.defect]] = (byDefect[DEFECT_LABEL[e.defect]] ?? 0) + (e.defectQty ?? 0);
  const links = await noteLinks();
  return {
    customer: c.name,
    requirements: { containment: `${c.csr.containmentHours} h`, interim8D: `${c.csr.interimWorkingDays} working days`, final8D: `${c.csr.finalDays} days`, bands: `green ≤ ${c.csr.ppmGreenMax} PPM, yellow ≤ ${c.csr.ppmYellowMax} PPM, red above` },
    window: `${s.windowDays} days`, shipped: s.shipped, rejects: s.rejectsAfter, ppm: s.ppmAfter, band: s.bandAfter,
    moreRejectsToNextBand: s.rejectsToNextBand,
    rejectsByDefect: byDefect,
    escapesInWindow: inWindow.length,
    chartPage: links.nexura ? `${links.nexura}/escapes` : undefined,
  };
}

/** recurrence-check: has this part / defect / line failed before, and did the fix hold? */
export async function recurrenceAction(payload: Payload) {
  const w = await world();
  const partNo = str(payload.part);
  const part = partNo ? w.parts.find((p) => p.partNo.toLowerCase() === partNo.toLowerCase() || Object.values(p.customerPartNos ?? {}).some((x) => x.toLowerCase() === partNo.toLowerCase())) : undefined;
  if (!part) return { error: 'Which part? Our part number or the customer\'s.', parts: w.parts.map((p) => `${p.partNo} ${p.name}`) };
  const defect = (str(payload.defect) as DefectCode | undefined) ?? undefined;
  const lookback = num(payload.lookbackDays) ?? 365;
  const tz = w.calendar.timeZone;
  const all = w.escapes.filter((e) => e.partNo === part.partNo && (!defect || e.defect === defect)).sort((a, b) => b.reportedAt.localeCompare(a.reportedAt));
  const r = recurrence({ partNo: part.partNo, defect: defect ?? all[0]?.defect ?? 'other', line: part.line, reportedAt: new Date().toISOString() }, w.escapes, lookback);
  return {
    part: `${part.partNo} ${part.name}`, line: part.line, lookbackDays: lookback,
    escapes: all.map((e) => ({ ...(isJiraKey(e.issueKey ?? '') ? { ticket: e.issueKey } : { reference: `${e.issueKey ?? e.id} (8D record from before Nexura; not a Jira ticket, do not link it)` }), reported: fmtInstant(e.reportedAt, tz).split(',')[0], defect: DEFECT_LABEL[e.defect], pcs: e.defectQty ?? null, eightDClosed: e.closedAt ? fmtInstant(e.closedAt, tz).split(',')[0] : null })),
    otherEscapesSameLine: r.sameLine.filter((e) => e.partNo !== part.partNo).map((e) => `${e.partNo} ${DEFECT_LABEL[e.defect]}`),
    verdict: all.length > 1 && all.slice(1).some((e) => e.closedAt && Date.parse(e.closedAt) < Date.parse(all[0]!.reportedAt))
      ? 'Recurring after a closed 8D: the corrective action did not hold. Re-open the root-cause analysis (D4) rather than repeating containment.'
      : all.length ? 'No recurrence after a closed 8D.' : 'No earlier escapes for this part.',
  };
}

/** quality-stats: aggregates for charts (by defect, line, customer, month). */
export async function qualityStatsAction(payload: Payload) {
  const w = await world();
  const by = (str(payload.groupBy) ?? 'defect').toLowerCase();
  const rows: Record<string, { escapes: number; pcs: number; cost: number }> = {};
  const currency = (await getSettings()).quality.currency;
  const lineOf = (partNo: string) => w.parts.find((p) => p.partNo === partNo)?.line ?? 'unknown';
  for (const e of w.escapes) {
    const k = by === 'line' ? (e.line ?? lineOf(e.partNo)) : by === 'customer' ? (w.customers.find((c) => c.id === e.customerId)?.name ?? e.customerId) : by === 'month' ? e.reportedAt.slice(0, 7) : DEFECT_LABEL[e.defect];
    rows[k] = rows[k] ?? { escapes: 0, pcs: 0, cost: 0 };
    rows[k]!.cost += pastEscapeCost(e, w.parts.find((p) => p.partNo === e.partNo), w.customers.find((c) => c.id === e.customerId));
    rows[k]!.escapes++;
    rows[k]!.pcs += e.defectQty ?? 0;
  }
  const bands = w.customers.map((c) => {
    const s = scorecardImpact({ customerId: c.id, csr: c.csr, shipments: w.shipments, escapes: w.escapes, now: new Date() });
    return { customer: c.name, ppm: s.ppmAfter, band: band(s.ppmAfter, c.csr) };
  });
  const links = await noteLinks();
  return { groupBy: by, rows: Object.entries(rows).map(([key, v]) => ({ key, escapes: v.escapes, pcs: v.pcs, knownCost: money(v.cost, currency) , _c: v.cost })).sort((a, b) => b._c - a._c || b.pcs - a.pcs).map(({ _c, ...x }) => x), costNote: 'knownCost = rejected parts × part cost + customer complaint fees; sort, freight and line-stop charges are shown per escape in escape-brief.', customerBands: bands, totalEscapes: w.escapes.length, chartPage: links.nexura ? `${links.nexura}/escapes` : undefined, note: 'Do not draw charts yourself; link to chartPage for charts.' };
}

/** draft-8d-section: factual drafts of D2 / D3 for the engineer to review. Nothing is sent. */
export async function draft8DAction(payload: Payload) {
  const issueKey = str(payload.issueKey) ?? payload.context?.jira?.issueKey;
  const section = (str(payload.section) ?? 'D2').toUpperCase();
  if (!issueKey) return { error: 'Which complaint? e.g. KCQ-1.' };
  if (!(await canSee([issueKey])).has(issueKey)) return { error: `You cannot see ${issueKey}.` };
  const cur = await currentAnalysis(issueKey);
  if (!cur) return { error: `${issueKey} is not a tracked quality escape.` };
  const v = escapeView(cur.record, cur.analysis, cur.world);
  if (section === 'D2') return { section: 'D2 Problem description (5W2H)', draft: v.d2, rules: 'Keep every number and lot exactly as given. You may improve wording only.' };
  if (section === 'D3') {
    const live = await taskStatuses(cur.record.tasks.map((t) => t.key));
    const sorts = sortSummary(cur.record.sorts);
    const lines = [
      `Containment scope: ${v.exposure ? `${n(v.exposure.totals.atRisk)} suspect pcs in ${v.exposure.suspects.length} lots (${v.exposure.suspects.map((s) => s.lotNo).join(', ')})` : 'not yet scoped'}.`,
      ...v.actions.map((a) => { const st = a.taskKey ? live[a.taskKey] : undefined; return `- ${a.title}${a.taskKey ? ` [${a.taskKey}: ${st ? (st.done ? `DONE (${st.status})` : `NOT DONE, status ${st.status}`) : 'status unknown'}]` : ' [no task]'}`; }),
      cur.record.sorts.length ? `Sort results so far: ${n(sorts.inspected)} inspected, ${n(sorts.rejected)} rejected (${sorts.rejectRatePct}%).` : 'Sort results: not yet recorded.',
      `Containment clock: ${v.clocks.find((c) => c.key === 'containment')?.remaining ?? 'n/a'}.`,
    ];
    return { section: 'D3 Interim containment actions', draft: lines.join('\n'), rules: 'Report each action with its status exactly as given. Write "planned" or "in progress" for anything NOT DONE; never say completed, initiated or underway unless it is DONE. Do not claim containment is complete unless the containment clock shows done.' };
  }
  return { error: 'Nexura drafts D2 and D3 from facts. D4–D8 need the team\'s investigation; ask the engineer for the root cause.' };
}


/** goals-at-risk: company goals this complaint puts at risk (Teamwork Graph), what else rides on them, and who is on the tasks. */
export async function goalsAtRiskAction(payload: Payload) {
  const issueKey = str(payload.issueKey) ?? payload.context?.jira?.issueKey;
  if (!issueKey) return { error: 'Which complaint? Give the request key, e.g. KCQ-1.' };
  if (!(await canSee([issueKey])).has(issueKey)) return { error: `You cannot see ${issueKey}, or it does not exist.` };
  const g = await goalContext(issueKey, payload.context?.cloudId);
  const cur = await currentAnalysis(issueKey);
  const v = cur ? escapeView(cur.record, cur.analysis, cur.world) : null;
  const base = await site();
  const link = (k: string) => (base ? `${base}/browse/${k}` : undefined);
  return {
    complaint: { ticket: issueKey, ticketUrl: link(issueKey), customer: v?.customer, part: v?.part?.partNo, defect: v?.defect, piecesAtRisk: v?.exposure?.totals.atRisk ?? null, flags: v?.flags ?? [] },
    scorecard: v?.scorecard ? { customer: v.customerName, ppmBefore: v.scorecard.ppmBefore, ppmAfter: v.scorecard.ppmAfter, bandAfter: v.scorecard.bandAfter } : null,
    goals: g.goals.map((x) => ({
      goal: x.name, goalUrl: x.url, due: x.due ?? null,
      otherWorkOnThisGoal: x.related.map((r) => ({ ticket: r.key, ticketUrl: link(r.key), summary: r.summary, status: r.status, done: r.done, isQualityEscape: r.isEscape })),
      openQualityEscapesOnThisGoal: 1 + x.related.filter((r) => r.isEscape && !r.done).length,
    })),
    peopleOnLinkedTasks: g.people.map((p) => p.name),
    linkedTasks: g.tasks.map((t) => ({ ticket: t.key, ticketUrl: link(t.key), summary: t.summary })),
    source: g.fromTeamworkGraph ? 'Goals, related work and people: Atlassian Teamwork Graph, as you see it. Escape facts: Nexura register.' : 'The Teamwork Graph did not answer. Say that no goal information is available right now; do not guess.',
    rules: g.goals.length ? 'Only name the goals listed here. Explain the risk with the numbers given (pieces at risk, PPM after). Do not invent targets or dates.' : 'This complaint is not linked to any company goal in the Teamwork Graph. Say so, and suggest linking it to a goal in Jira.',
  };
}

/** draft-containment-step: the draft for a containment task, built from the register. */
export async function draftStepAction(payload: Payload) {
  const taskKey = str(payload.taskKey) ?? payload.context?.jira?.issueKey;
  if (!taskKey) return { error: 'Which containment task? e.g. CB-12.' };
  if (!(await canSee([taskKey])).has(taskKey)) return { error: `You cannot see ${taskKey}, or it does not exist.` };
  const existing = await getDraft(taskKey);
  if (existing?.state === 'sent') return { taskKey, status: `Already approved by ${existing.approvedBy} and sent. Nothing left to do.` };
  const built = await buildDraft(taskKey);
  if (!built) return { error: `${taskKey} is not a Nexura containment task. Containment tasks are created by Nexura for a quality complaint.` };
  return {
    taskKey, complaint: built.complaintKey, to: built.draft.to, channel: built.draft.channel, subject: built.draft.subject,
    draft: draftText(built.draft), onApprove: built.draft.onApprove,
    pendingDraft: existing?.state === 'pending' ? draftText(existing) : null,
    rules: 'You may make the wording clearer or shorter, but keep every number, lot, shipment, date and time exactly as given. Then call submit-containment-draft. Nothing is sent until a person approves.',
  };
}

/** submit-containment-draft: post the reviewed draft on the task for a person to approve. */
export async function submitStepAction(payload: Payload) {
  const taskKey = str(payload.taskKey) ?? payload.context?.jira?.issueKey;
  if (!taskKey) return { error: 'Which containment task?' };
  if (!(await canSee([taskKey])).has(taskKey)) return { error: `You cannot see ${taskKey}, or it does not exist.` };
  const r = await submitDraft(taskKey, 'agent', str(payload.text));
  if (!r.ok) return { error: r.error };
  const base = await site();
  return { taskKey, status: 'Draft posted on the task, waiting for a person to approve it. Nothing has been sent.', subject: r.draft.subject, onApprove: r.draft.onApprove, taskUrl: base ? `${base}/browse/${taskKey}` : undefined };
}

/** approve-containment-draft: a person approves; the reply is sent / the instruction issued and the task closed. */
export async function approveStepAction(payload: Payload & { context?: { accountId?: string } }) {
  const taskKey = str(payload.taskKey) ?? payload.context?.jira?.issueKey;
  if (!taskKey) return { error: 'Which containment task?' };
  const r = await approveDraft(taskKey, (payload.context as { accountId?: string } | undefined)?.accountId);
  return r.ok ? { taskKey, status: r.sent } : { error: r.error };
}
