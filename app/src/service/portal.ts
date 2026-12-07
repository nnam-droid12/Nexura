/**
 * What the customer sees on their request in the customer portal: a live containment tracker.
 * Only their own facts: their shipments and plants, the steps of the containment, the 8D
 * milestones and when good parts reach their line. Never costs, other customers, internal notes
 * or the scorecard.
 */
import api, { route } from '@forge/api';
import { fmtInstant, sortSummary } from '@nexura/core';
import { currentAnalysis } from './escape';
import { getDraft } from './crew';

type StepState = 'done' | 'in_progress' | 'planned';
export interface PortalStep { label: string; state: StepState; detail?: string }

const n = (x: number) => x.toLocaleString('en-GB');

/** The signed-in customer can open this request (customers only see their own or their organization's). */
export async function customerCanSee(requestKey: string): Promise<boolean> {
  const r = await api.asUser().requestJira(route`/rest/servicedeskapi/request/${requestKey}`, { headers: { Accept: 'application/json' } });
  return r.status === 200;
}

async function doneTasks(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql: `key in (${keys.join(',')})`, fields: ['status'], maxResults: 100 }),
  });
  if (res.status !== 200) return new Set();
  const j = (await res.json()) as { issues?: { key: string; fields: { status?: { statusCategory?: { key?: string } } } }[] };
  return new Set((j.issues ?? []).filter((i) => i.fields.status?.statusCategory?.key === 'done').map((i) => i.key));
}

export async function portalTracker(requestKey: string) {
  const cur = await currentAnalysis(requestKey);
  if (!cur?.analysis.escape) return null;
  const { record, analysis: a, world: w } = cur;
  const e = a.escape!;
  const tz = w.calendar.timeZone;
  const done = await doneTasks(record.tasks.map((t) => t.key));
  const taskFor = (actionKey: string) => record.tasks.find((t) => t.actionKey === actionKey);
  const state = async (actionKey: string): Promise<StepState> => {
    const t = taskFor(actionKey);
    if (!t) return 'planned';
    if (done.has(t.key)) return 'done';
    return (await getDraft(t.key)) ? 'in_progress' : 'planned';
  };

  const steps: PortalStep[] = [];
  const ack = a.actions.find((x) => x.key === `ack:${e.customerId}`);
  if (ack) steps.push({ label: 'Containment plan sent to you', state: await state(ack.key) });
  for (const x of a.actions) {
    if (x.kind === 'quarantine') steps.push({ label: `${n(x.qty ?? 0)} suspect parts at our plant quarantined`, state: await state(x.key) });
  }
  for (const s of a.exposure?.inTransit.filter((s) => s.customerId === e.customerId) ?? []) {
    steps.push({ label: `Shipment ${s.asn} (${n(s.qty)} pcs) stopped before delivery to ${s.plant}`, state: await state(`intercept:${s.asn}`) });
  }
  for (const p of a.exposure?.byPlant.filter((p) => p.customerId === e.customerId) ?? []) {
    const sorts = record.sorts.filter((s) => s.location.toLowerCase().includes(p.plant.toLowerCase().split(' ')[0]!));
    const sum = sortSummary(sorts);
    const st = await state(`sort:${p.customerId}:${p.plant}`);
    steps.push({
      label: `100% sort of ${n(p.qty)} delivered parts at ${p.plant}`,
      state: st === 'done' ? 'done' : sum.inspected ? 'in_progress' : st,
      detail: sum.inspected ? `${n(sum.inspected)} checked so far, ${n(sum.rejected)} rejected, ${n(Math.max(0, p.qty - sum.inspected))} to go.` : undefined,
    });
  }
  for (const x of a.actions.filter((x) => x.kind === 'hold_material')) steps.push({ label: 'Raw material on hold and being tested', state: await state(x.key) });
  for (const x of a.actions.filter((x) => x.kind === 'line_check')) steps.push({ label: 'Our production line checked and a clean point set', state: await state(x.key) });

  const milestones = a.clocks.map((c) => ({
    label: c.key === 'containment' ? 'Containment confirmed' : c.key === 'interim' ? 'Interim 8D report' : 'Final 8D report',
    due: fmtInstant(c.dueAt, tz),
    state: (c.doneAt ? 'done' : 'planned') as StepState,
    doneAt: c.doneAt ? fmtInstant(c.doneAt, tz) : null,
  }));

  const ls = a.lineStop && a.lineStop.state !== 'unknown' && a.lineStop.best && a.lineStop.runoutAt ? a.lineStop : null;
  const part = w.parts.find((p) => p.partNo === e.partNo);
  const cpn = part?.customerPartNos?.[e.customerId];
  return {
    requestKey,
    part: cpn ? `${cpn} (our ${e.partNo})` : e.partNo,
    lots: e.lotNos,
    suspectLots: (a.exposure?.suspects ?? []).filter((s) => e.lotNos.includes(s.lot.lotNo) || a.exposure!.delivered.concat(a.exposure!.inTransit).some((x) => x.lotNo === s.lot.lotNo && x.customerId === e.customerId)).map((s) => s.lot.lotNo),
    steps,
    milestones,
    supply: ls ? { goodPartsBy: fmtInstant(ls.best!.readyAt, tz), how: ls.best!.label, yourStockLastsUntil: fmtInstant(ls.runoutAt!, tz), inTime: Date.parse(ls.best!.readyAt) <= Date.parse(ls.runoutAt!) } : null,
    updated: fmtInstant(new Date().toISOString(), tz),
    timeZone: tz,
  };
}
