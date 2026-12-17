/** Quality-escape resolvers: the panel, the Escapes home tab, the demo world and Assets publishing. */
import api, { route } from '@forge/api';
import type Resolver from '@forge/resolver';
import { DEFECT_LABEL, exampleRegisterCsv, money, escapeClocks, fmtInstant, formatDuration, reasonText, type EscapeAnalysis, type QualityWorld } from '@nexura/core';
import { listEscapes, loadWorld, purgeAll, type EscapeRecord } from '../db/quality';
import { analyseComplaint, currentAnalysis, inspectPhotos, isDemoCustomer, markMilestone, skipAhead, worldConfig } from '../service/escape';
import { createSampleComplaint, loadQualityDemo, publishDemoPhase, qualityDemoState, refreshDemoDates, removeQualityDemo, serviceProjects } from '../service/quality-demo';
import { registerStatus, removeImported, runImport, type UploadedFile } from '../service/register';
import { PHASES, type Phase } from '../service/assets-sync';
import { ensureSchema } from '../service/schema-guard';
import { gateFor, save8D } from '../service/eightd';
import { kvs } from '@forge/kvs';
import { buildGraph } from './graph';
import { goalContext, rememberCloudId } from '../service/goals';
import { approveDraft, crewTaskView, getDraft, submitDraft } from '../service/crew';
import { assertCanEdit, canSee } from '../service/access';
import { getSettings, isQualityProject, saveSettings, type QualitySettings } from '../settings';

interface Ctx { accountId?: string; cloudId?: string; extension?: { issue?: { key?: string } } }
type Req<P = Record<string, unknown>> = { payload: P; context: Ctx };

const n = (x: number) => x.toLocaleString('en-GB');

export type TaskLive = { status: string; done: boolean; assignee?: string | null; agent?: boolean; draft?: 'pending' | 'sent' | null };

export function escapeView(record: EscapeRecord, a: EscapeAnalysis, w: QualityWorld, taskStatus: Record<string, TaskLive> = {}) {
  const tz = w.calendar.timeZone;
  const e = a.escape ?? record.escape;
  const part = w.parts.find((p) => p.partNo === e.partNo);
  const cust = w.customers.find((c) => c.id === e.customerId);
  const windowHours = w.policy?.windowHours ?? 48;
  return {
    issueKey: e.issueKey ?? record.escape.issueKey,
    id: e.id,
    stage: record.stage,
    customer: cust?.name ?? null,
    plant: e.plant ?? null,
    part: part ? { partNo: part.partNo, name: part.name, customerPartNo: part.customerPartNos?.[e.customerId] ?? null, safety: !!part.safety } : (e.partNo ? { partNo: e.partNo, name: '', customerPartNo: null, safety: false } : null),
    defect: DEFECT_LABEL[e.defect], defectCode: e.defect,
    defectQty: e.defectQty ?? null,
    lots: e.lotNos,
    reportedAt: e.reportedAt,
    reportedLabel: fmtInstant(e.reportedAt, tz),
    flags: [a.parsed.safety && 'Safety-related', a.parsed.lineStop && 'Customer line stop', a.parsed.controlledShippingThreat && 'Controlled-shipping threat', (a.recurrence?.afterClosure.length ?? 0) > 0 && 'Repeat after closed 8D'].filter(Boolean) as string[],
    clocks: a.clocks.map((c) => ({
      key: c.key, label: c.label, discipline: c.discipline, rule: c.rule, state: c.state,
      dueLabel: fmtInstant(c.dueAt, tz), dueAt: c.dueAt,
      remaining: c.state === 'met' || c.state === 'met_late' ? `done ${fmtInstant(c.doneAt!, tz)}` : c.state === 'overdue' ? `overdue by ${formatDuration(-c.remainingMs)}` : `${formatDuration(c.remainingMs)} left`,
      pctUsed: Math.max(0, Math.min(100, Math.round((1 - c.remainingMs / Math.max(1, Date.parse(c.dueAt) - Date.parse(c.startAt))) * 100))),
    })),
    exposure: a.exposure ? {
      totals: a.exposure.totals,
      suspects: a.exposure.suspects.map((s) => ({ lotNo: s.lot.lotNo, partNo: s.lot.partNo, qty: s.lot.qty, made: fmtInstant(s.lot.producedAt, tz), line: s.lot.line, tool: s.lot.tool ?? '', why: reasonText(s, windowHours), reported: s.reasons.includes('reported') })),
      warehouse: a.exposure.warehouse.map((s) => ({ location: s.location, lotNo: s.lotNo, qty: s.qty })),
      inTransit: a.exposure.inTransit.map((s) => ({ asn: s.asn, lotNo: s.lotNo, qty: s.qty, to: `${w.customers.find((c) => c.id === s.customerId)?.name ?? s.customerId} ${s.plant}`, eta: s.eta ? fmtInstant(s.eta, tz) : '' })),
      byPlant: a.exposure.byPlant.map((p) => ({ plant: `${w.customers.find((c) => c.id === p.customerId)?.name ?? p.customerId} ${p.plant}`, qty: p.qty, asns: p.asns, lots: p.lotNos })),
    } : null,
    lineStop: a.lineStop ? {
      state: a.lineStop.state,
      headline: a.lineStop.headline,
      plant: a.lineStop.plant,
      runoutLabel: a.lineStop.runoutAt ? fmtInstant(a.lineStop.runoutAt, tz) : null,
      runoutIn: a.lineStop.runoutAt ? (Date.parse(a.lineStop.runoutAt) > Date.now() ? `in ${formatDuration(Date.parse(a.lineStop.runoutAt) - Date.now())}` : 'now') : null,
      basis: a.lineStop.basis ?? null,
      runoutHours: a.lineStop.runoutAt ? Math.max(0, Math.round((Date.parse(a.lineStop.runoutAt) - Date.now()) / 360_000) / 10) : null,
      options: a.lineStop.options.map((o) => ({ key: o.key, label: o.label, ready: fmtInstant(o.readyAt, tz), hours: Math.max(0, Math.round((Date.parse(o.readyAt) - Date.now()) / 360_000) / 10), detail: o.detail, inTime: a.lineStop!.runoutAt ? Date.parse(o.readyAt) <= Date.parse(a.lineStop!.runoutAt) : null, best: o === a.lineStop!.best })),
      advice: a.lineStop.advice,
      question: a.lineStop.question ?? null,
    } : null,
    cost: a.cost && (a.cost.committed || a.cost.atRisk || a.cost.missing.length) ? {
      headline: a.cost.headline,
      committed: money(a.cost.committed, a.cost.currency),
      atRisk: a.cost.atRisk ? money(a.cost.atRisk, a.cost.currency) : null,
      lines: a.cost.lines.map((l) => ({ key: l.key, label: l.label, amount: money(l.amount, a.cost!.currency), basis: l.basis, risk: l.kind === 'risk' })),
      missing: a.cost.missing,
    } : null,
    scorecard: a.scorecard && a.scorecard.shipped > 0 ? a.scorecard : null,
    recurrence: (a.recurrence?.samePartDefect ?? []).map((r) => ({ id: r.issueKey ?? r.id, when: fmtInstant(r.reportedAt, tz).split(',')[0], qty: r.defectQty ?? null, closed: r.closedAt ? fmtInstant(r.closedAt, tz).split(',')[0] : null })),
    sameLine: (a.recurrence?.sameLine ?? []).filter((r) => !(a.recurrence?.samePartDefect ?? []).includes(r)).map((r) => `${r.partNo} ${DEFECT_LABEL[r.defect].toLowerCase()}`),
    actions: a.actions.map((x) => {
      const t = record.tasks.find((k) => k.actionKey === x.key);
      const live = t ? taskStatus[t.key] : undefined;
      return { key: x.key, kind: x.kind, title: x.title, detail: x.detail, qty: x.qty ?? null, taskKey: t?.key ?? null, status: live?.status ?? null, done: !!live?.done, assignee: live?.assignee ?? null, agent: !!live?.agent, draft: live?.draft ?? null };
    }),
    questions: a.questions,
    labels: a.labels.map((l) => ({ file: l.file, part: l.facts.partNo ?? null, lot: l.facts.lotNo ?? null, qty: l.facts.qty ?? null, supplier: l.facts.supplier ?? null })),
    labelMismatches: a.labelCheck.mismatches,
    inspection: record.inspection ?? null,
    d2: record.eightD.d2Problem ?? null,
    customerName: cust?.name ?? null,
    atRiskLabel: a.exposure ? `${n(a.exposure.totals.atRisk)} pcs at risk` : null,
  };
}

/** A request that just arrived in a quality space: the analysis is probably still running. */
async function stillReading(issueKey: string): Promise<boolean> {
  if (!isQualityProject(await getSettings(), issueKey.split('-')[0]!)) return false;
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=created`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return false;
  const created = ((await res.json()) as { fields?: { created?: string } }).fields?.created;
  return !!created && Date.now() - Date.parse(created) < 90_000;
}

export async function taskStatuses(keys: string[]): Promise<Record<string, TaskLive>> {
  if (!keys.length) return {};
  const jql = `key in (${keys.join(',')})`;
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql, fields: ['status', 'assignee'], maxResults: 100 }),
  });
  if (res.status !== 200) return {};
  const j = (await res.json()) as { issues?: { key: string; fields: { status?: { name?: string; statusCategory?: { key?: string } }; assignee?: { displayName?: string; accountType?: string } | null } }[] };
  const drafts = await Promise.all((j.issues ?? []).map((i) => getDraft(i.key)));
  return Object.fromEntries((j.issues ?? []).map((i, n) => [i.key, {
    status: i.fields.status?.name ?? '', done: i.fields.status?.statusCategory?.key === 'done',
    assignee: i.fields.assignee?.displayName ?? null, agent: i.fields.assignee?.accountType === 'app',
    draft: drafts[n]?.state ?? null,
  }]));
}

async function assertCanView(issueKey: string): Promise<void> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=key`);
  if (res.status !== 200) throw new Error('You do not have access to this issue.');
}

async function assertAdmin(): Promise<void> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  const j = (await res.json()) as { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
  if (!j.permissions?.ADMINISTER?.havePermission) throw new Error('Only Jira admins can do this.');
}

export function registerQuality(resolver: Resolver): void {
  resolver.define('escape.get', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanView(issueKey);
    const cur = await currentAnalysis(issueKey);
    if (!cur) return { escape: null, reading: await stillReading(issueKey) };
    const statuses = await taskStatuses(cur.record.tasks.map((t) => t.key));
    return { escape: escapeView(cur.record, cur.analysis, cur.world, statuses), demo: { canSkip: !!(await qualityDemoState()) && await isDemoCustomer(cur.record.escape.customerId), skippedHours: cur.record.skippedHours ?? 0 } };
  });

  resolver.define('escape.skip', async ({ payload, context }: Req<{ issueKey?: string; hours: number }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanEdit(issueKey);
    return skipAhead(issueKey, Number(payload.hours), context.accountId ?? 'user');
  });

  resolver.define('escape.analyse', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanEdit(issueKey);
    return analyseComplaint(issueKey, { force: true });
  });

  resolver.define('escape.milestone', async ({ payload, context }: Req<{ issueKey?: string; milestone: 'containment' | 'interim' | 'final' }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanEdit(issueKey);
    if (!['containment', 'interim', 'final'].includes(payload.milestone)) throw new Error('Unknown milestone.');
    await markMilestone(issueKey, payload.milestone, context.accountId ?? 'user');
    return { ok: true };
  });

  /** The Escapes tab: every escape with live clocks, most urgent first. */
  resolver.define('escapes.list', async () => {
    await ensureSchema();
    const q = (await getSettings()).quality;
    const [all, world] = await Promise.all([listEscapes(300), loadWorld(worldConfig(q))]);
    // Only complaints this person can open in Jira.
    const visible = await canSee(all.filter((r) => r.text).map((r) => r.escape.issueKey ?? ''));
    const records = all.filter((r) => visible.has(r.escape.issueKey ?? ''));
    const now = new Date();
    const rows = records.filter((r) => r.text).map((r) => {
      const cust = world.customers.find((c) => c.id === r.escape.customerId);
      const clocks = cust ? escapeClocks(r.escape, cust.csr, world.calendar, now) : [];
      const next = clocks.filter((c) => !c.doneAt).sort((a, b) => a.remainingMs - b.remainingMs)[0];
      const part = world.parts.find((p) => p.partNo === r.escape.partNo);
      return {
        issueKey: r.escape.issueKey, customer: cust?.name ?? '—', plant: r.escape.plant ?? '', partNo: r.escape.partNo, partName: part?.name ?? '',
        defect: DEFECT_LABEL[r.escape.defect], qty: r.escape.defectQty ?? null, lots: r.escape.lotNos, stage: r.stage, tasks: r.tasks.length,
        next: next ? { label: next.label, state: next.state, due: fmtInstant(next.dueAt, world.calendar.timeZone), remaining: next.state === 'overdue' ? `overdue ${formatDuration(-next.remainingMs)}` : `${formatDuration(next.remainingMs)} left`, ms: next.remainingMs } : null,
        reportedAt: r.escape.reportedAt,
      };
    });
    rows.sort((a, b) => (a.next?.ms ?? Infinity) - (b.next?.ms ?? Infinity));
    return { rows, register: { parts: world.parts.length, lots: world.lots.length, shipments: world.shipments.length, customers: world.customers.length } };
  });

  // UI Kit's <Frame> cannot carry context, so the chosen ticket is remembered per user.
  const graphKey = (accountId?: string) => `nexura:graph:${accountId ?? 'anon'}`;
  resolver.define('graph.select', async ({ payload, context }: Req<{ issueKey: string }>) => {
    await assertCanView(payload.issueKey);
    await kvs.set(graphKey(context.accountId), payload.issueKey);
    return { ok: true };
  });
  resolver.define('graph.get', async ({ context }: Req) => {
    const issueKey = (await kvs.get(graphKey(context.accountId))) as string | undefined;
    if (!issueKey) throw new Error('No ticket selected.');
    await assertCanView(issueKey);
    await rememberCloudId(context.cloudId);
    return buildGraph(issueKey, context.cloudId);
  });
  // Findings the Nexura Photo Inspector agent stored after a person approved them.
  resolver.define('escape.photos', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/properties/nexura.photoFindings`, { headers: { Accept: 'application/json' } });
    // The agent is an optional add-on: without an inspection space the panel does not mention it.
    const available = !!(await getSettings()).quality.inspectionSpace;
    if (res.status !== 200) return { findings: null, available };
    return { findings: ((await res.json()) as { value?: unknown }).value ?? null, available };
  });
  resolver.define('escape.inspect', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanEdit(issueKey);
    return inspectPhotos(issueKey);
  });
  resolver.define('assets.lots', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanView(issueKey);
    const cur = await currentAnalysis(issueKey);
    const lots = cur?.analysis.exposure?.suspects.map((s) => s.lot.lotNo) ?? [];
    const { lotLinks } = await import('../service/assets-link');
    return lotLinks(lots);
  });
  resolver.define('portal.tracker', async ({ payload, context }: Req<{ requestKey?: string }>) => {
    const key = payload.requestKey ?? (context.extension as { request?: { key?: string } } | undefined)?.request?.key;
    if (!key) return { tracker: null };
    const { customerCanSee, portalTracker } = await import('../service/portal');
    if (!(await customerCanSee(key))) return { tracker: null };
    return { tracker: await portalTracker(key) };
  });
  resolver.define('crew.task', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanView(issueKey);
    return { task: await crewTaskView(issueKey) };
  });
  resolver.define('crew.draft', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanEdit(issueKey);
    const r = await submitDraft(issueKey, 'person');
    if (!r.ok) throw new Error(r.error);
    return { ok: true };
  });
  resolver.define('crew.approve', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanEdit(issueKey);
    const r = await approveDraft(issueKey, context.accountId);
    if (!r.ok) throw new Error(r.error);
    return { sent: r.sent };
  });
  resolver.define('escape.goals', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanView(issueKey);
    await rememberCloudId(context.cloudId);
    return goalContext(issueKey, context.cloudId);
  });

  resolver.define('escape.8d', async ({ payload, context }: Req<{ issueKey?: string }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanView(issueKey);
    return { eightD: await gateFor(issueKey) };
  });

  resolver.define('escape.8d.save', async ({ payload, context }: Req<{ issueKey?: string; patch: Record<string, unknown> }>) => {
    const issueKey = payload.issueKey ?? context.extension?.issue?.key;
    if (!issueKey) throw new Error('No issue in context.');
    await assertCanEdit(issueKey);
    const r = await save8D(issueKey, (payload.patch ?? {}) as never, context.accountId ?? 'user');
    return { eightD: await gateFor(issueKey), gate: r.gate };
  });

  // ---------------- demo world + Assets (admins) ----------------
  resolver.define('settings.get', async () => (await getSettings()).quality);
  resolver.define('settings.save', async ({ payload }: Req<{ quality: Partial<QualitySettings> }>) => {
    await assertAdmin();
    return (await saveSettings({ quality: payload.quality as QualitySettings })).quality;
  });
  resolver.define('assets.field', async () => {
    await assertAdmin();
    const { createAssetsField } = await import('../service/assets-link');
    return createAssetsField((await getSettings()).quality.projects);
  });
  resolver.define('assets.link', async ({ payload }: Req<{ issueKey: string }>) => {
    await assertAdmin();
    const cur = await currentAnalysis(payload.issueKey);
    if (!cur?.analysis.exposure) throw new Error(`${payload.issueKey} has no suspect lots.`);
    const { linkLotsToComplaint } = await import('../service/assets-link');
    return linkLotsToComplaint(payload.issueKey, cur.analysis.exposure.suspects.map((s) => s.lot.lotNo), 'user');
  });
  resolver.define('admin.purge', async ({ payload }: Req<{ confirm: string }>) => {
    await assertAdmin();
    if (payload.confirm !== 'DELETE ALL') throw new Error('Type DELETE ALL to confirm.');
    await ensureSchema();
    await purgeAll();
    return { purged: true };
  });
  resolver.define('qdemo.projects', async () => { await assertAdmin(); return { projects: await serviceProjects() }; });
  resolver.define('qdemo.status', async () => ({ state: await qualityDemoState(), phases: PHASES }));
  resolver.define('qdemo.load', async ({ payload }: Req<{ serviceProject: string }>) => {
    await assertAdmin();
    if (!payload.serviceProject) throw new Error('Choose the service project where customer complaints arrive.');
    return { state: await loadQualityDemo({ serviceProject: payload.serviceProject }) };
  });
  resolver.define('qdemo.publish', async ({ payload }: Req<{ phase: Phase }>) => {
    await assertAdmin();
    if (!PHASES.includes(payload.phase)) throw new Error('Unknown phase.');
    return publishDemoPhase(payload.phase);
  });
  resolver.define('qdemo.refresh', async () => { await assertAdmin(); return { state: await refreshDemoDates() }; });
  // ---------------- the supplier's own register ----------------
  resolver.define('register.status', async () => registerStatus());
  resolver.define('register.import', async ({ payload, context }: Req<{ files?: UploadedFile[]; example?: boolean; save?: boolean; replace?: boolean; dateOrder?: string }>) => {
    await assertAdmin();
    const files = payload.example ? exampleRegisterCsv() : (Array.isArray(payload.files) ? payload.files : []);
    return runImport({ files, save: payload.save === true, replace: payload.replace !== false, dateOrder: payload.dateOrder === 'mdy' ? 'mdy' : 'dmy', by: context.accountId ?? 'user' });
  });
  resolver.define('register.remove', async ({ context }: Req<Record<string, never>>) => { await assertAdmin(); await removeImported(context.accountId ?? 'user'); return { ok: true }; });
  resolver.define('qdemo.sample', async () => {
    await assertAdmin();
    const r = await createSampleComplaint();
    const { queueAnalysis } = await import('../handlers');
    await queueAnalysis(r.key);
    return r;
  });
  resolver.define('qdemo.remove', async () => { await assertAdmin(); return removeQualityDemo(); });
}
