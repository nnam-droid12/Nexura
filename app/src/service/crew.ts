/**
 * The containment crew: people and the Nexura agent work the same containment tasks.
 *
 *   1. A task is assigned to the Nexura Quality Agent (or a person presses "Draft it").
 *   2. The draft is built from the register; the agent may tighten the wording but not the figures.
 *      It is posted on the task, the task moves to an approval status (or In Progress) and is
 *      labelled nexura-awaiting-approval.
 *   3. A person approves (panel button, or "approve" to the agent, which Rovo confirms first).
 *      Only then does anything go out: the customer reply is posted as a reply on the complaint
 *      by that person; internal instructions are issued on the task. The task is closed.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { containmentDraft, doc, draftText, p, strong, t, ul, unknownNumbers, type StepDraft } from '@nexura/core';
import { listEscapes, type EscapeRecord } from '../db/quality';
import { addActivity } from '../db/activity';
import { currentAnalysis } from './escape';
import { notifyChanged } from './notify';
import { getSettings } from '../settings';

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };
export const AWAITING = 'nexura-awaiting-approval';

export interface StoredDraft extends StepDraft {
  taskKey: string;
  complaintKey: string;
  actionKey: string;
  kind: string;
  /** Who drafted it: the agent or a person. */
  by: 'agent' | 'person';
  draftedAt: string;
  state: 'pending' | 'sent';
  approvedBy?: string;
  /** Their account, so the name can be refreshed or erased when Atlassian reports a change. */
  approvedById?: string;
  approvedAt?: string;
}

const draftKey = (taskKey: string) => `nexura:draft:${taskKey}`;
export const getDraft = async (taskKey: string) => ((await kvs.get(draftKey(taskKey))) as StoredDraft | undefined) ?? null;

export const saveDraft = (d: StoredDraft) => kvs.set(draftKey(d.taskKey), d);

/** The escape and action a containment task belongs to. */
export async function taskContext(taskKey: string) {
  const rec = (await listEscapes(500)).find((r) => r.tasks.some((x) => x.key === taskKey));
  if (!rec?.escape.issueKey) return null;
  const task = rec.tasks.find((x) => x.key === taskKey)!;
  const cur = await currentAnalysis(rec.escape.issueKey);
  if (!cur) return null;
  const action = cur.analysis.actions.find((x) => x.key === task.actionKey);
  return { record: cur.record as EscapeRecord, analysis: cur.analysis, world: cur.world, task, action, complaintKey: rec.escape.issueKey };
}

/** The draft Nexura would write for a task, built only from the register. */
export async function buildDraft(taskKey: string): Promise<{ draft: StepDraft; complaintKey: string; actionKey: string; kind: string; facts: string } | null> {
  const ctx = await taskContext(taskKey);
  if (!ctx?.action) return null;
  const supplier = (await getSettings()).quality.supplierName || undefined;
  const draft = containmentDraft(ctx.action, ctx.analysis, ctx.world, { supplier, complaintKey: ctx.complaintKey });
  // Everything a reviewer may quote: the draft itself plus the analysis it came from.
  const facts = [draftText(draft), JSON.stringify(ctx.analysis.exposure ?? {}), JSON.stringify(ctx.analysis.lineStop ?? {}), JSON.stringify(ctx.analysis.clocks), ctx.complaintKey, taskKey].join('\n');
  return { draft, complaintKey: ctx.complaintKey, actionKey: ctx.action.key, kind: ctx.action.kind, facts };
}

export async function transitionTo(taskKey: string, pick: (to: { name: string; category: string }) => boolean, asUser: boolean): Promise<string | null> {
  const req = asUser ? api.asUser() : api.asApp();
  const res = await req.requestJira(route`/rest/api/3/issue/${taskKey}/transitions`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return null;
  const ts = (((await res.json()) as { transitions?: { id: string; to?: { name?: string; statusCategory?: { key?: string } } }[] }).transitions ?? [])
    .map((x) => ({ id: x.id, name: x.to?.name ?? '', category: x.to?.statusCategory?.key ?? '' }));
  const tr = ts.find(pick);
  if (!tr) return null;
  const r = await req.requestJira(route`/rest/api/3/issue/${taskKey}/transitions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ transition: { id: tr.id } }) });
  return r.status < 300 ? tr.name : null;
}

const draftDoc = (d: StepDraft, heading: string, note: string) => doc(
  { type: 'panel', attrs: { panelType: 'note' }, content: [
    p(strong(heading)),
    p(strong('To: '), t(d.to)),
    p(strong('Subject: '), t(d.subject)),
    ...groupBody(d.body),
    p(t(note)),
  ] } as never,
);

function groupBody(body: string[]) {
  const out: ReturnType<typeof p>[] = [];
  let items: string[] = [];
  const flush = () => { if (items.length) { out.push(ul(...items.map((x) => [t(x.slice(2))])) as never); items = []; } };
  for (const b of body) { if (b.startsWith('- ')) items.push(b); else { flush(); out.push(p(t(b))); } }
  flush();
  return out;
}

/**
 * Save a draft for a task and put it up for approval. `text` is the reviewer's (agent's) version;
 * it may reword but must not bring in figures the register does not hold.
 */
export async function submitDraft(taskKey: string, by: 'agent' | 'person', text?: string): Promise<{ ok: true; draft: StoredDraft } | { ok: false; error: string }> {
  const built = await buildDraft(taskKey);
  if (!built) return { ok: false, error: `${taskKey} is not a Nexura containment task.` };
  const existing = await getDraft(taskKey);
  if (existing?.state === 'sent') return { ok: false, error: `${taskKey} was already approved and sent by ${existing.approvedBy ?? 'a person'}.` };
  let draft = built.draft;
  if (text && text.trim()) {
    const bad = unknownNumbers(text, built.facts);
    if (bad.length) return { ok: false, error: `The draft has figures that are not in the register: ${bad.join(', ')}. Use the figures from draft-containment-step exactly.` };
    const lines = text.trim().split(/\r?\n/).filter((l) => !/^(to|subject):/i.test(l.trim()));
    draft = { ...draft, body: lines.map((l) => l.trim().replace(/^[*•]\s+/, '- ')).filter(Boolean) };
  }
  const stored: StoredDraft = { ...draft, taskKey, complaintKey: built.complaintKey, actionKey: built.actionKey, kind: built.kind, by, draftedAt: new Date().toISOString(), state: 'pending' };
  await kvs.set(draftKey(taskKey), stored);

  const who = by === 'agent' ? 'Drafted by the Nexura Quality Agent' : 'Drafted by Nexura';
  await api.asApp().requestJira(route`/rest/api/3/issue/${taskKey}/comment`, {
    method: 'POST', headers: JSON_HEADERS,
    body: JSON.stringify({ body: draftDoc(draft, `${who}: waiting for approval`, `Nothing has been sent. On approval: ${draft.onApprove} Approve it in the Nexura panel on this task.`) }),
  });
  await api.asApp().requestJira(route`/rest/api/3/issue/${taskKey}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ update: { labels: [{ add: AWAITING }] } }) });
  await transitionTo(taskKey, (s) => /approv|review/i.test(s.name), false) ?? await transitionTo(taskKey, (s) => s.category === 'indeterminate' && !/wait|block/i.test(s.name), false);
  await addActivity({ at: stored.draftedAt, kind: 'crew_draft', issue_key: built.complaintKey, actor: by === 'agent' ? 'nexura-agent' : 'nexura', summary: `${taskKey}: ${draft.subject} drafted, waiting for approval.` });
  await notifyChanged([built.complaintKey, taskKey], 'task');
  return { ok: true, draft: stored };
}

/** A person approves: send (customer reply) or issue (internal), then close the task. Runs as that person. */
export async function approveDraft(taskKey: string, accountId: string | undefined): Promise<{ ok: true; sent: string } | { ok: false; error: string }> {
  const d = await getDraft(taskKey);
  if (!d) return { ok: false, error: `There is no draft on ${taskKey} yet.` };
  if (d.state === 'sent') return { ok: false, error: `${taskKey} was already approved by ${d.approvedBy ?? 'a person'}.` };
  const see = await api.asUser().requestJira(route`/rest/api/3/issue/${taskKey}?fields=summary`, { headers: { Accept: 'application/json' } });
  if (see.status !== 200) return { ok: false, error: `You cannot open ${taskKey}.` };
  const me = await api.asUser().requestJira(route`/rest/api/3/myself`, { headers: { Accept: 'application/json' } });
  const name = me.status === 200 ? ((await me.json()) as { displayName?: string }).displayName ?? 'a person' : 'a person';

  let sent: string;
  if (d.channel === 'customer_reply') {
    // A reply to the customer, posted by the person who approved it (JSM emails it to the customer).
    const r = await api.asUser().requestJira(route`/rest/api/3/issue/${d.complaintKey}/comment`, {
      method: 'POST', headers: JSON_HEADERS,
      body: JSON.stringify({ body: doc(...(groupBody(d.body) as never[])) }),
    });
    if (r.status >= 300) return { ok: false, error: `Jira did not accept the reply on ${d.complaintKey} (${r.status}). Are you an agent on that service space?` };
    sent = `Reply sent to the customer on ${d.complaintKey}.`;
  } else {
    sent = `Issued on ${taskKey}.`;
  }
  await api.asUser().requestJira(route`/rest/api/3/issue/${taskKey}/comment`, {
    method: 'POST', headers: JSON_HEADERS,
    body: JSON.stringify({ body: doc({ type: 'panel', attrs: { panelType: 'success' }, content: [p(strong(`Approved by ${name}`), t(` and ${d.channel === 'customer_reply' ? `sent to the customer on ${d.complaintKey}` : 'issued'}: ${d.subject}`))] } as never) }),
  });
  await api.asApp().requestJira(route`/rest/api/3/issue/${taskKey}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ update: { labels: [{ remove: AWAITING }] } }) });
  const closed = await transitionTo(taskKey, (s) => s.category === 'done' && !/cancel|declin|won/i.test(s.name), true);
  await kvs.set(draftKey(taskKey), { ...d, state: 'sent', approvedBy: name, approvedById: accountId, approvedAt: new Date().toISOString() } satisfies StoredDraft);
  await addActivity({ at: new Date().toISOString(), kind: 'crew_approved', issue_key: d.complaintKey, actor: accountId ?? 'user', summary: `${taskKey}: ${d.subject} approved. ${sent}` });
  await notifyChanged([d.complaintKey, taskKey], 'task');
  return { ok: true, sent: `${sent}${closed ? ` ${taskKey} moved to ${closed}.` : ''}` };
}

/** What the task panel shows. */
export async function crewTaskView(taskKey: string) {
  const ctx = await taskContext(taskKey);
  if (!ctx) return null;
  const d = await getDraft(taskKey);
  const built = d ? null : await buildDraft(taskKey);
  return {
    taskKey, complaintKey: ctx.complaintKey, title: ctx.task.title, kind: ctx.task.kind,
    customer: ctx.world.customers.find((c) => c.id === ctx.record.escape.customerId)?.name ?? null,
    lineStop: ctx.analysis.lineStop && ctx.analysis.lineStop.state !== 'unknown' ? ctx.analysis.lineStop.headline : null,
    draft: d ?? (built ? { ...built.draft, state: 'preview' as const } : null),
  };
}
