/**
 * Quality escapes inside Jira.
 *  complaint request created/edited → deterministic analysis → containment tasks →
 *  internal "Quality escape brief" → clocks watched every few minutes.
 * No AI anywhere in this path. Every number comes from @nexura/core and the register.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  adfToText,
  analyzeEscape,
  clockAlertNote,
  civilInZone,
  escapeBriefNote,
  escapeClocks,
  nextClock,
  textHash,
  type ActionItem,
  type EscapeAnalysis,
  type QualityWorld,
} from '@nexura/core';
import { addActivity } from '../db/activity';
import { getEscapeByIssue, listEscapes, loadWorld, saveEscape, type EscapeRecord, type EscapeStage, type EscapeTask } from '../db/quality';
import { getSettings, type QualitySettings } from '../settings';
import { notifyChanged } from './notify';
import { ensureSchema } from './schema-guard';
import { noteLinks, postComment } from './speak';
import { labelFactsFor } from '../adapters/labels';

type Doc = ReturnType<typeof escapeBriefNote>;

export function worldConfig(q: QualitySettings) {
  return { calendar: { timeZone: q.timeZone, holidays: q.holidays }, policy: { windowHours: q.windowHours, includeMaterial: true }, logistics: { sortCrewHours: q.sortCrewHours, sortRatePerHour: q.sortRatePerHour, transitHours: q.transitHours, productionHours: q.productionHours }, rates: { currency: q.currency, sortCostPerHour: q.sortCostPerHour, premiumFreight: q.premiumFreight, sortRatePerHour: q.sortRatePerHour } };
}

interface IssueFacts {
  key: string;
  projectKey: string;
  summary: string;
  text: string;
  created: string;
  reporterEmail?: string;
  reporterName?: string;
}

/** `someone@halden.example` becomes `@halden.example`. */
export const domainOnly = (email?: string) => (email?.includes('@') ? `@${email.split('@').pop()!.toLowerCase()}` : undefined);

async function issueFacts(issueKey: string): Promise<IssueFacts | null> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,created,project,reporter`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return null;
  const j = (await res.json()) as { key: string; fields: { summary?: string; description?: unknown; created?: string; project?: { key?: string }; reporter?: { emailAddress?: string; displayName?: string } } };
  let reporterEmail = j.fields.reporter?.emailAddress;
  if (!reporterEmail) {
    // JSM exposes the customer's email to the service project on the request resource.
    const r = await api.asApp().requestJira(route`/rest/servicedeskapi/request/${issueKey}`, { headers: { Accept: 'application/json' } });
    if (r.status === 200) reporterEmail = ((await r.json()) as { reporter?: { emailAddress?: string } }).reporter?.emailAddress;
  }
  // Only the domain is needed (it identifies the customer), so the person's address is never stored.
  reporterEmail = domainOnly(reporterEmail);
  const summary = j.fields.summary ?? '';
  return {
    key: j.key, projectKey: j.fields.project?.key ?? '', summary,
    text: `${summary}\n${adfToText(j.fields.description as never)}`,
    created: j.fields.created ? new Date(j.fields.created).toISOString() : new Date().toISOString(),
    reporterEmail, reporterName: j.fields.reporter?.displayName,
  };
}

/** Is there anything quality-related at all? Avoid briefing "please reset my password". */
const looksLikeComplaint = (a: EscapeAnalysis) => a.parsed.defects.length > 0 || a.parsed.partNos.length > 0 || a.parsed.lotNos.length > 0;

function stageOf(r: Pick<EscapeRecord, 'escape'>, a: EscapeAnalysis): EscapeStage {
  if (!a.escape) return 'needs_info';
  if (r.escape.closedAt) return 'closed';
  if (r.escape.interimAt) return 'interim_sent';
  if (r.escape.containedAt) return 'contained';
  return 'containing';
}

const nextDue = (a: EscapeAnalysis) => nextClock(a.clocks)?.dueAt ?? null;

interface TypeChoice { id: string; name: string; subtask: boolean }

/**
 * Which issue type to use for containment work in a project: the configured name if it exists;
 * otherwise a sub-task type (when the tasks live under the complaint itself), else a task-like type.
 */
export async function chooseIssueType(projectKey: string, preferred: string, underComplaint: boolean): Promise<TypeChoice | null> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=100`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return null;
  const j = (await res.json()) as { issueTypes?: { id: string; name: string; subtask: boolean }[]; values?: { id: string; name: string; subtask: boolean }[] };
  const types = j.issueTypes ?? j.values ?? [];
  const exact = types.find((t) => t.name.toLowerCase() === preferred.toLowerCase());
  if (exact) return exact;
  if (underComplaint) {
    const sub = types.find((t) => t.subtask);
    if (sub) return sub;
  }
  return types.find((t) => !t.subtask && /task/i.test(t.name)) ?? types.find((t) => !t.subtask) ?? null;
}

async function createTask(projectKey: string, issueType: string, complaintKey: string, x: ActionItem, tz: string): Promise<string | null> {
  const underComplaint = projectKey === complaintKey.split('-')[0];
  const type = await chooseIssueType(projectKey, issueType, underComplaint);
  if (!type) { console.warn(`[nexura] no usable issue type for containment tasks in ${projectKey}`); return null; }
  const description = {
    type: 'doc', version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: x.detail }] },
      { type: 'paragraph', content: [{ type: 'text', text: `Containment for ${complaintKey}. Created by Nexura from the traceability register.`, marks: [{ type: 'em' }] }] },
    ],
  };
  const fields: Record<string, unknown> = {
    project: { key: projectKey },
    issuetype: { id: type.id },
    summary: x.title.slice(0, 250),
    description,
    labels: ['nexura-containment', `nexura-escape-${complaintKey.toLowerCase()}`],
    ...(type.subtask ? { parent: { key: complaintKey } } : {}),
  };
  if (x.dueAt) fields.duedate = civilInZone(x.dueAt, tz);
  let res = await api.asApp().requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ fields }) });
  if (res.status === 400 && fields.duedate) {
    // Some screens do not allow the due date: retry without it rather than lose the task.
    delete fields.duedate;
    res = await api.asApp().requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ fields }) });
  }
  if (res.status >= 300) {
    console.warn(`[nexura] could not create containment task in ${projectKey}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    return null;
  }
  const key = ((await res.json()) as { key: string }).key;
  if (type.subtask) return key; // already under the complaint
  await api.asApp().requestJira(route`/rest/api/3/issueLink`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: { name: 'Relates' }, inwardIssue: { key }, outwardIssue: { key: complaintKey } }),
  });
  return key;
}

export interface EscapeResult { status: 'analysed' | 'not_a_complaint' | 'not_found' | 'unchanged'; escapeId?: string; tasks?: number; atRisk?: number }

/** Analyse (or re-analyse) a complaint request. Idempotent: tasks are created once per action key. */
export async function analyseComplaint(issueKey: string, opts: { force?: boolean; now?: Date; demo?: boolean } = {}): Promise<EscapeResult> {
  await ensureSchema();
  const settings = await getSettings();
  const q = settings.quality;
  const facts = await issueFacts(issueKey);
  if (!facts) return { status: 'not_found' };
  const existing = await getEscapeByIssue(issueKey);
  if (existing && !opts.force && textHash(existing.text) === textHash(facts.text)) return { status: 'unchanged', escapeId: existing.escape.id };

  const world: QualityWorld = await loadWorld(worldConfig(q));
  const now = opts.now ?? new Date();
  const id = existing?.escape.id ?? `ESC-${issueKey}`;
  let labels: { file: string; facts: import('@nexura/core').LabelFacts }[] = [];
  try {
    labels = await labelFactsFor(issueKey, { lots: world.lots.map((l) => l.lotNo), parts: world.parts.flatMap((p) => [p.partNo, ...Object.values(p.customerPartNos ?? {})]) });
  } catch (e) {
    console.warn(`[nexura] label photos on ${issueKey} could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  const analysis = analyzeEscape({
    id, text: facts.text, reporterEmail: facts.reporterEmail, reportedAt: existing?.escape.reportedAt ?? facts.created, now, world, issueKey, labels,
    overrides: existing?.overrides,
    milestones: existing ? { containedAt: existing.escape.containedAt, interimAt: existing.escape.interimAt, closedAt: existing.escape.closedAt } : undefined,
    replies: existing?.replies,
  });
  if (!existing && !looksLikeComplaint(analysis)) return { status: 'not_a_complaint' };

  const record: EscapeRecord = {
    escape: analysis.escape ?? { id, customerId: '', partNo: '', lotNos: [], defect: analysis.parsed.defects[0] ?? 'other', reportedAt: facts.created, issueKey },
    stage: 'new',
    text: facts.text,
    reporterEmail: facts.reporterEmail,
    overrides: existing?.overrides,
    tasks: existing?.tasks ?? [],
    eightD: existing?.eightD ?? {},
    sorts: existing?.sorts ?? [],
    alerts: existing?.alerts ?? [],
    questions: analysis.questions,
    demo: existing?.demo ?? opts.demo,
    labels,
    inspection: existing?.inspection,
    replies: existing?.replies,
  };
  record.stage = stageOf(record, analysis);

  // Containment tasks, once per action.
  if (q.createTasks && analysis.actions.length) {
    const target = q.actionsProject || facts.projectKey;
    const have = new Set(record.tasks.map((t) => t.actionKey));
    for (const x of analysis.actions) {
      if (have.has(x.key)) continue;
      const key = await createTask(target, q.taskType, issueKey, x, q.timeZone);
      if (key) record.tasks.push({ key, actionKey: x.key, title: x.title, kind: x.kind } satisfies EscapeTask);
    }
  }

  if (!record.eightD.d2Problem && analysis.escape) {
    const { draftProblemStatement } = await import('@nexura/core');
    record.eightD.d2Problem = draftProblemStatement({
      escape: analysis.escape,
      part: world.parts.find((p) => p.partNo === analysis.escape!.partNo),
      customer: world.customers.find((c) => c.id === analysis.escape!.customerId),
      exposure: analysis.exposure ?? undefined,
      defectEvidence: analysis.parsed.defectEvidence,
    });
  }

  // Photos go to the Photo Inspector agent (a separate, optional app) through a linked work item.
  if (q.inspectionSpace && !record.inspection && !opts.demo) {
    try {
      const { requestPhotoInspection } = await import('./inspection');
      const cust = world.customers.find((c) => c.id === record.escape.customerId)?.name;
      await requestPhotoInspection(issueKey, record, q.inspectionSpace, [cust, record.escape.partNo, record.escape.defect.replace('_', ' ')].filter(Boolean).join(', '));
    } catch (e) { console.warn(`[nexura] photo inspection not opened for ${issueKey}: ${e instanceof Error ? e.message : String(e)}`); }
  }

  await saveEscape(record, nextDue(analysis));

  // The brief: once per distinct analysis.
  const links = await noteLinks();
  const doc: Doc = escapeBriefNote(analysis, world, { ...links, tasks: record.tasks.map((t) => ({ key: t.key, title: t.title })) });
  const sig = textHash(JSON.stringify([analysis.escape?.lotNos, analysis.exposure?.totals, analysis.parsed.missing, record.tasks.length, analysis.labelCheck.mismatches]));
  const said = `nexura:said:qbrief:${textHash(issueKey)}:${sig}`;
  if (!(await kvs.get(said))) {
    if (await postComment(issueKey, doc, true)) await kvs.set(said, now.toISOString());
  }

  // Put the suspect lots on the complaint as Assets objects (when the "Suspect lots" field exists).
  if (analysis.exposure && !opts.demo) {
    try {
      const { linkLotsToComplaint } = await import('./assets-link');
      const r = await linkLotsToComplaint(issueKey, analysis.exposure.suspects.map((s) => s.lot.lotNo));
      console.log(`[nexura] ${issueKey}: Assets lots ${r.linked.length ? `linked (${r.linked.join(', ')}) in ${r.field}` : `not linked: ${r.reason}`}`);
    } catch (e) { console.warn(`[nexura] ${issueKey}: Assets link failed: ${e instanceof Error ? e.message : String(e)}`); }
  }

  if (analysis.escape && !record.alerts.some((a) => a.startsWith('status:'))) {
    const moved = await moveOnOpen(issueKey, analysis.parsed.safety);
    if (moved) { record.alerts.push(`status:${moved.toLowerCase()}`); await saveEscape(record, nextDue(analysis)); }
  }

  const cust = world.customers.find((c) => c.id === record.escape.customerId)?.name ?? 'Unknown customer';
  await addActivity({
    at: now.toISOString(), kind: 'escape', issue_key: issueKey, actor: 'nexura',
    summary: analysis.escape
      ? `${cust}: ${analysis.escape.defectQty ?? '?'} pcs ${analysis.escape.defect.replace('_', ' ')} on ${analysis.escape.partNo}; ${analysis.exposure?.suspects.length ?? 0} suspect lots, ${(analysis.exposure?.totals.atRisk ?? 0).toLocaleString('en-GB')} pcs at risk; ${record.tasks.length} containment tasks.`
      : `Possible quality complaint on ${issueKey}: asked for ${analysis.questions.length} missing facts.`,
  });
  await notifyChanged([issueKey], 'escape');
  return { status: 'analysed', escapeId: id, tasks: record.tasks.length, atRisk: analysis.exposure?.totals.atRisk };
}

/** Current analysis for display (panel, home, Rovo). Recomputed live so clocks are always current. */
export async function currentAnalysis(issueKey: string, now = new Date()): Promise<{ record: EscapeRecord; analysis: EscapeAnalysis; world: QualityWorld } | null> {
  await ensureSchema();
  const record = await getEscapeByIssue(issueKey);
  if (!record) return null;
  const q = (await getSettings()).quality;
  const world = await loadWorld(worldConfig(q));
  const analysis = analyzeEscape({
    id: record.escape.id, text: record.text, reporterEmail: record.reporterEmail, reportedAt: record.escape.reportedAt, now, world, issueKey, labels: record.labels ?? [],
    overrides: record.overrides,
    milestones: { containedAt: record.escape.containedAt, interimAt: record.escape.interimAt, closedAt: record.escape.closedAt },
    replies: record.replies,
  });
  return { record, analysis, world };
}

/**
 * A comment on a complaint. When it is the customer's own public reply (usually their email) and
 * it carries stock figures, Nexura adds it to the escape, recomputes the line-stop countdown and
 * tells the team in an internal note. Other comments are ignored.
 */
export async function readCustomerReply(issueKey: string, commentId: string): Promise<{ status: string; state?: string }> {
  const seen = `nexura:reply:${textHash(`${issueKey}:${commentId}`)}`;
  if (await kvs.get(seen)) return { status: 'seen' };
  await ensureSchema();
  if (!(await getEscapeByIssue(issueKey))) return { status: 'not_an_escape' };
  const [cr, ir] = await Promise.all([
    api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`, { headers: { Accept: 'application/json' } }),
    api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=reporter`, { headers: { Accept: 'application/json' } }),
  ]);
  if (cr.status !== 200) return { status: `comment_${cr.status}` };
  const c = (await cr.json()) as { body?: unknown; created?: string; jsdPublic?: boolean; author?: { accountId?: string; accountType?: string } };
  const reporter = ir.status === 200 ? ((await ir.json()) as { fields?: { reporter?: { accountId?: string } } }).fields?.reporter?.accountId : undefined;
  const fromCustomer = c.author?.accountType === 'customer' || (!!reporter && c.author?.accountId === reporter);
  if (!fromCustomer || c.jsdPublic === false) return { status: 'not_customer' };
  await kvs.set(seen, new Date().toISOString());
  return applyCustomerReply(issueKey, adfToText(c.body as never).slice(0, 4000), c.created ? new Date(c.created).toISOString() : new Date().toISOString());
}

/** The customer's reply text, already checked to be theirs: update the countdown if it has figures. */
export async function applyCustomerReply(issueKey: string, text: string, at: string): Promise<{ status: string; state?: string; before?: string }> {
  const before = await currentAnalysis(issueKey);
  if (!before?.analysis.escape) return { status: 'not_an_escape' };
  const { parseLineSupply } = await import('@nexura/core');
  const found = parseLineSupply(text, before.analysis.lineStop?.usagePerHour);
  if (found.coverHours === undefined && found.usagePerHour === undefined) return { status: 'no_figures' };
  const record = before.record;
  record.replies = [...(record.replies ?? []), { at, text }];
  await saveEscape(record, nextDue(before.analysis));
  const after = await currentAnalysis(issueKey);
  const ls = after?.analysis.lineStop;
  if (!after || !ls) return { status: 'saved' };
  const tz = after.world.calendar.timeZone;
  const cust = after.world.customers.find((x) => x.id === record.escape.customerId)?.name ?? 'The customer';
  const { supplyReplyNote } = await import('@nexura/core');
  await postComment(issueKey, supplyReplyNote({ customer: cust, evidence: found.evidence, before: before.analysis.lineStop, after: ls, timeZone: tz, now: new Date().toISOString() }), true);
  await addActivity({ at: new Date().toISOString(), kind: 'escape', issue_key: issueKey, actor: 'customer', summary: `${cust} replied with stock figures (${found.evidence.join('; ')}): line-stop countdown ${before.analysis.lineStop?.state ?? 'unknown'} -> ${ls.state}.` });
  await notifyChanged([issueKey], 'escape');
  return { status: 'updated', state: ls.state, before: before.analysis.lineStop?.state };
}

/** Record a milestone (containment confirmed, interim 8D sent, 8D closed). */
export async function markMilestone(issueKey: string, key: 'containment' | 'interim' | 'final', by: string, at = new Date()): Promise<EscapeRecord> {
  const cur = await currentAnalysis(issueKey, at);
  if (!cur) throw new Error('This request is not a tracked quality escape.');
  const { record, analysis } = cur;
  const field = key === 'containment' ? 'containedAt' : key === 'interim' ? 'interimAt' : 'closedAt';
  record.escape = { ...record.escape, [field]: at.toISOString() };
  record.stage = stageOf(record, analysis);
  const fresh = await currentAnalysis(issueKey, at);
  await saveEscape(record, fresh ? nextClock(escapeClocks(record.escape, fresh.world.customers.find((c) => c.id === record.escape.customerId)!.csr, fresh.world.calendar, at))?.dueAt ?? null : null);
  if (key === 'containment' && record.alerts.some((a) => a === 'status:escalated')) {
    const moved = await moveTo(issueKey, 'in_progress');
    if (moved) { record.alerts.push(`status:${moved.toLowerCase()}`); await saveEscape(record, null); }
  }
  await addActivity({ at: at.toISOString(), kind: 'milestone', issue_key: issueKey, actor: by, summary: `${issueKey}: ${key === 'containment' ? 'containment confirmed' : key === 'interim' ? 'interim 8D sent' : '8D closed'}.` });
  await notifyChanged([issueKey], 'milestone');
  return record;
}

/** Every few minutes: post due-soon / overdue alerts once per clock state. */
export async function checkClocks(now = new Date()): Promise<{ checked: number; alerts: number }> {
  await ensureSchema();
  const q = (await getSettings()).quality;
  const open = (await listEscapes(1000)).filter((r) => r.stage !== 'closed' && r.escape.customerId && r.text);
  if (!open.length) return { checked: 0, alerts: 0 };
  const world = await loadWorld(worldConfig(q));
  let alerts = 0;
  for (const r of open) {
    const cust = world.customers.find((c) => c.id === r.escape.customerId);
    if (!cust || !r.escape.issueKey) continue;
    const clocks = escapeClocks(r.escape, cust.csr, world.calendar, now);
    let changed = false;
    for (const c of clocks) {
      if (c.state !== 'due_soon' && c.state !== 'overdue') continue;
      const tag = `${c.key}:${c.state}`;
      if (r.alerts.includes(tag)) continue;
      if (await postComment(r.escape.issueKey, clockAlertNote(c, cust.name, world.calendar.timeZone), true)) {
        r.alerts.push(tag); changed = true; alerts++;
        await addActivity({ at: now.toISOString(), kind: c.state === 'overdue' ? 'clock_overdue' : 'clock_due_soon', issue_key: r.escape.issueKey, actor: 'nexura', summary: `${r.escape.issueKey}: ${c.label} ${c.state === 'overdue' ? 'is overdue' : 'is due soon'} (${cust.name}).` });
      }
    }
    if (changed) {
      await saveEscape(r, nextClock(clocks)?.dueAt ?? null);
      await notifyChanged([r.escape.issueKey], 'clock');
    }
  }
  return { checked: open.length, alerts };
}

/**
 * A containment task changed status. When every containment task of an escape is done and the
 * containment clock is still open, ask the engineer to confirm containment to the customer.
 * Nexura does not confirm it on its own: telling the customer is a human decision.
 */
export async function onContainmentTaskChanged(taskKey: string): Promise<{ escape?: string; done?: number; total?: number; prompted?: boolean }> {
  await ensureSchema();
  const rec = (await listEscapes(500)).find((r) => r.tasks.some((t) => t.key === taskKey));
  if (!rec || !rec.escape.issueKey || rec.escape.containedAt) return {};
  const keys = rec.tasks.map((t) => t.key);
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql: `key in (${keys.join(',')})`, fields: ['status'], maxResults: 100 }),
  });
  if (res.status !== 200) return { escape: rec.escape.issueKey };
  const issues = ((await res.json()) as { issues?: { key: string; fields: { status?: { statusCategory?: { key?: string } } } }[] }).issues ?? [];
  const done = issues.filter((i) => i.fields.status?.statusCategory?.key === 'done').length;
  await notifyChanged([rec.escape.issueKey], 'task');
  if (done < keys.length) return { escape: rec.escape.issueKey, done, total: keys.length };
  const tag = 'containment:all_tasks_done';
  if (rec.alerts.includes(tag)) return { escape: rec.escape.issueKey, done, total: keys.length };
  const { doc, p, strong, t } = await import('@nexura/core');
  const body = doc({ type: 'panel', attrs: { panelType: 'success' }, content: [
    p(strong('All containment actions are done'), t(' • by Nexura')),
    p(t(`${keys.length} of ${keys.length} containment tasks are closed (${keys.join(', ')}). Confirm containment to the customer with the sort results, then press `), strong('Containment confirmed'), t(' in the Nexura panel to stop the clock.')),
  ] });
  if (await postComment(rec.escape.issueKey, body as never, true)) {
    rec.alerts.push(tag);
    await saveEscape(rec, null);
    await addActivity({ at: new Date().toISOString(), kind: 'containment_ready', issue_key: rec.escape.issueKey, actor: 'nexura', summary: `${rec.escape.issueKey}: all ${keys.length} containment tasks done; waiting for the engineer to confirm containment.` });
  }
  return { escape: rec.escape.issueKey, done, total: keys.length, prompted: true };
}

type Target = 'escalated' | 'in_progress';

/**
 * Move a complaint to a working status with the workflow's own transition:
 *  - 'escalated'   → a status named Escalated (safety-related complaints)
 *  - 'in_progress' → In Progress / Work in progress (or another "in progress" category status that is not waiting/escalated)
 * Returns the status name moved to, or null when no suitable transition exists (status left alone).
 */
export async function moveTo(issueKey: string, target: Target): Promise<string | null> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return null;
  const j = (await res.json()) as { transitions?: { id: string; name: string; to?: { name?: string; statusCategory?: { key?: string } } }[] };
  const ts = j.transitions ?? [];
  const to = (t: { to?: { name?: string } }) => t.to?.name ?? '';
  const pick = target === 'escalated'
    ? ts.find((t) => /^escalated$/i.test(to(t))) ?? ts.find((t) => /escalat/i.test(`${t.name} ${to(t)}`))
    : ts.find((t) => /^(in progress|work in progress)$/i.test(to(t))) ?? ts.find((t) => /in progress|start|work/i.test(`${t.name} ${to(t)}`) && t.to?.statusCategory?.key === 'indeterminate' && !/wait|pending|escalat/i.test(to(t)));
  if (!pick) { console.log(`[nexura] ${issueKey}: no ${target} transition available (${ts.map(to).join(', ')})`); return null; }
  const r = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transition: { id: pick.id } }),
  });
  if (r.status >= 300) { console.log(`[nexura] ${issueKey}: could not move to ${to(pick)}: ${r.status} ${(await r.text()).slice(0, 200)}`); return null; }
  console.log(`[nexura] ${issueKey}: moved to ${to(pick)}`);
  return to(pick);
}

/** Safety-related escapes go to Escalated (falling back to In Progress); others go to In Progress. */
export async function moveOnOpen(issueKey: string, safety: boolean): Promise<string | null> {
  if (safety) return (await moveTo(issueKey, 'escalated')) ?? (await moveTo(issueKey, 'in_progress'));
  return moveTo(issueKey, 'in_progress');
}

/** Opens (if needed) the photo inspection for a complaint and hands it to the agent as the signed-in user. */
export async function inspectPhotos(issueKey: string): Promise<{ key: string }> {
  const cur = await currentAnalysis(issueKey);
  if (!cur) throw new Error(`${issueKey} is not a tracked quality escape.`);
  const q = (await getSettings()).quality;
  if (!q.inspectionSpace) throw new Error('Set the space for photo inspections in Nexura settings first.');
  const { requestPhotoInspection, readyInspection } = await import('./inspection');
  const { record, analysis, world } = cur;
  if (!record.inspection) {
    const cust = world.customers.find((c) => c.id === record.escape.customerId)?.name;
    const key = await requestPhotoInspection(issueKey, record, q.inspectionSpace, [cust, record.escape.partNo, record.escape.defect.replace('_', ' ')].filter(Boolean).join(', '));
    if (!key) throw new Error(`${issueKey} has no photos to inspect.`);
  }
  await readyInspection(record.inspection!.key);
  await saveEscape(record, nextDue(analysis));
  return { key: record.inspection!.key };
}

/**
 * The complaint was resolved: send the customer the 8D closure letter (a public reply, so JSM
 * emails it), once. Only when the 8D is complete; otherwise the team gets an internal note of
 * what is missing. Resolving the complaint is the engineer's approval to send it.
 */
export async function onComplaintResolved(issueKey: string): Promise<{ status: string }> {
  await ensureSchema();
  const rec = await getEscapeByIssue(issueKey);
  if (!rec?.escape.customerId || rec.alerts.some((a) => a.startsWith('closure:'))) return { status: 'skip' };
  const st = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=status`, { headers: { Accept: 'application/json' } });
  if (st.status !== 200) return { status: `issue_${st.status}` };
  const cat = ((await st.json()) as { fields?: { status?: { statusCategory?: { key?: string } } } }).fields?.status?.statusCategory?.key;
  if (cat !== 'done') return { status: 'open' };

  const q = (await getSettings()).quality;
  const world = await loadWorld(worldConfig(q));
  const { closureLetter, DEMO_SUPPLIER, doc, p, strong, t, ul } = await import('@nexura/core');
  const { closeGate } = await import('./eightd');
  const gate = closeGate(rec.escape.containedAt, rec.eightD ?? {});
  const letter = !gate.ok ? { ok: false as const, missing: gate.missing } : closureLetter({
    escape: rec.escape,
    part: world.parts.find((x) => x.partNo === rec.escape.partNo),
    customer: world.customers.find((x) => x.id === rec.escape.customerId),
    // Containment may be confirmed after the 8D was last saved: the confirmation is the D3 verification.
    eightD: { ...rec.eightD, d3Containment: { ...(rec.eightD?.d3Containment ?? {}), verifiedAt: rec.eightD?.d3Containment?.verifiedAt ?? rec.escape.containedAt } }, sorts: rec.sorts ?? [], supplier: q.supplierName || DEMO_SUPPLIER, complaintKey: issueKey, timeZone: world.calendar.timeZone,
  });
  const now = new Date().toISOString();
  if (!letter.ok) {
    await postComment(issueKey, doc({ type: 'panel', attrs: { panelType: 'warning' }, content: [
      p(strong('8D closure letter not sent'), t(' • by Nexura')),
      p(t('The complaint was resolved before the 8D was complete, so the customer has not been sent a closure summary. Still missing:')),
      ul(...letter.missing.map((m) => [t(m)])),
    ] }) as never, true);
    rec.alerts.push('closure:blocked');
    await saveEscape(rec, null);
    return { status: 'blocked' };
  }
  const sent = await postComment(issueKey, letter.doc, false);
  if (!sent) {
    await postComment(issueKey, doc({ type: 'panel', attrs: { panelType: 'warning' }, content: [
      p(strong('Send this 8D closure letter to the customer'), t(' • by Nexura: Jira did not let the app reply publicly, so please paste it as a reply to the customer.')),
      ...letter.text.split('\n').map((line) => p(t(line))),
    ] }) as never, true);
  }
  rec.alerts.push(sent ? 'closure:sent' : 'closure:manual');
  if (!rec.escape.closedAt) { rec.escape = { ...rec.escape, closedAt: now }; rec.stage = 'closed'; }
  if (!rec.eightD.d8ClosedAt) rec.eightD = { ...rec.eightD, d8ClosedAt: now };
  await saveEscape(rec, null);
  await addActivity({ at: now, kind: 'milestone', issue_key: issueKey, actor: 'nexura', summary: `${issueKey}: resolved; 8D closure letter ${sent ? 'emailed to the customer' : 'prepared for the engineer to send'}.` });
  await notifyChanged([issueKey], 'milestone');
  return { status: sent ? 'sent' : 'manual' };
}

/** Is this one of the demo world's customers (and not a real, imported one)? */
export async function isDemoCustomer(customerId: string): Promise<boolean> {
  const { listEntities } = await import('../db/quality');
  return (await listEntities<{ id: string }>('customer', 1000, ['demo'])).some((c) => c.id === customerId);
}

/**
 * Demo time travel for judges and videos: move a demo escape `hours` into the past, as if that
 * much time had passed. Clocks, the line-stop countdown and the cost move on; the clock check runs
 * at once so due-soon and overdue alerts appear. Only while the demo world is loaded.
 */
export async function skipAhead(issueKey: string, hours: number, by: string): Promise<{ skippedHours: number; lineStop?: string }> {
  const { qualityDemoState } = await import('./quality-demo');
  if (!(await qualityDemoState())) throw new Error('Skip ahead only works with the demo world loaded (Settings → Quality demo).');
  if (!(hours > 0 && hours <= 48)) throw new Error('Skip between 1 and 48 hours.');
  await ensureSchema();
  const rec = await getEscapeByIssue(issueKey);
  if (!rec) throw new Error('This request is not a tracked quality escape.');
  if (!(await isDemoCustomer(rec.escape.customerId))) throw new Error('Skip ahead only works on complaints from the demo customers.');
  const back = (iso?: string) => (iso ? new Date(Date.parse(iso) - hours * 3_600_000).toISOString() : iso);
  rec.escape = { ...rec.escape, reportedAt: back(rec.escape.reportedAt)!, containedAt: back(rec.escape.containedAt), interimAt: back(rec.escape.interimAt), closedAt: back(rec.escape.closedAt) };
  rec.replies = rec.replies?.map((r) => ({ ...r, at: back(r.at)! }));
  rec.skippedHours = (rec.skippedHours ?? 0) + hours;
  await saveEscape(rec, null);
  const cur = await currentAnalysis(issueKey);
  if (cur) await saveEscape(cur.record, nextDue(cur.analysis));
  await checkClocks();
  await addActivity({ at: new Date().toISOString(), kind: 'demo', issue_key: issueKey, actor: by, summary: `${issueKey}: demo time moved ${hours} h ahead (${rec.skippedHours} h in total).` });
  await notifyChanged([issueKey], 'escape');
  return { skippedHours: rec.skippedHours, lineStop: cur?.analysis.lineStop?.state };
}
