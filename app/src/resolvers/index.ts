/** UI bridge resolvers. Reads use the app's ledger; anything customer-facing runs as the user. */
import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';
import { checkDraft, draftCustomerUpdate, transitionByUser } from '@nexura/core';
import {
  activitySince,
  addActivity,
  getPromise,
  latestActivityId,
  listCustomers,
  listForCustomer,
  listForIssue,
  listInbox,
  pipelineStats,
  purgeAll,
  upsertPromise,
  type InboxFilter,
} from '../db/ledger';
import { ingestComment } from '../service/ingest';
import { runImpact } from '../service/impact';
import { notifyChanged } from '../service/notify';
import { ensureSchema } from '../service/schema-guard';
import { getSettings, saveSettings, type Settings } from '../settings';
import { toView } from './view';
import { buildGraph } from './graph';
import { promiseStatsAction } from '../actions';
import { demoProjects, demoState, loadDemo, removeDemo, simulateDemo } from '../service/demo';
import { reviewTicket } from '../service/teammate';
import { workItemContext } from '../adapters/twg';
import { kvs } from '@forge/kvs';
import { probeAssets } from '../adapters/assets';
import { registerQuality } from './quality';

interface Ctx { accountId?: string; cloudId?: string; extension?: { issue?: { key?: string }; project?: { key?: string } } }
type Req<P = Record<string, unknown>> = { payload: P; context: Ctx };

const resolver = new Resolver();

/** The user must be able to see the issue a promise belongs to. */
async function assertCanView(issueKey: string): Promise<void> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=key`);
  if (res.status !== 200) throw new Error('You do not have access to this issue.');
}

async function assertAdmin(): Promise<void> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  const body = (await res.json()) as { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
  if (!body.permissions?.ADMINISTER?.havePermission) throw new Error('Only Jira admins can change Nexura settings.');
}

async function loadForUser(id: string) {
  await ensureSchema();
  const p = await getPromise(id);
  if (!p) throw new Error('Promise not found.');
  await assertCanView(p.sourceIssueKey);
  return p;
}

// ---------------- reads ----------------

resolver.define('issue.promises', async ({ payload, context }: Req<{ issueKey?: string }>) => {
  await ensureSchema();
  const issueKey = payload.issueKey ?? context.extension?.issue?.key;
  if (!issueKey) throw new Error('No issue in context.');
  await assertCanView(issueKey);
  const [rows, settings] = await Promise.all([listForIssue(issueKey), getSettings()]);
  // Promises a customer asked about on this ticket (e.g. an emailed question) appear here too.
  const askedIds = ((await kvs.get(`nexura:inquiry:${issueKey}`)) as string[] | undefined) ?? [];
  const asked = (await Promise.all(askedIds.filter((id) => !rows.some((p) => p.id === id)).map((id) => getPromise(id)))).filter((p): p is NonNullable<typeof p> => !!p);
  const views = [...rows.map((p) => toView(p, issueKey)), ...asked.map((p) => ({ ...toView(p, issueKey), role: 'asked_here' as const }))];
  return { issueKey, mode: settings.aiMode, promises: views, latestActivity: await latestActivityId() };
});

resolver.define('inbox.list', async ({ payload }: Req<InboxFilter>) => {
  await ensureSchema();
  const rows = await listInbox(payload ?? {});
  return { promises: rows.map((p) => toView(p)), latestActivity: await latestActivityId() };
});

resolver.define('customers.list', async () => {
  await ensureSchema();
  return { customers: await listCustomers() };
});

resolver.define('customer.ledger', async ({ payload }: Req<{ customer: string }>) => {
  await ensureSchema();
  return { customer: payload.customer, promises: (await listForCustomer(payload.customer)).map((p) => toView(p)) };
});

resolver.define('promise.get', async ({ payload }: Req<{ id: string }>) => toView(await loadForUser(payload.id)));

/** UI Kit's <Frame> cannot carry context, so the user's chosen promise is remembered per user. */
const graphKey = (accountId?: string) => `nexura:graph-selection:${accountId ?? 'anon'}`;

resolver.define('graph.select', async ({ payload, context }: Req<{ promiseId: string }>) => {
  const p = await loadForUser(payload.promiseId);
  await kvs.set(graphKey(context.accountId), payload.promiseId);
  // Warm the Teamwork Graph answer while the modal opens (the Preview API answers intermittently).
  const key = p.target.workItemKey ?? p.sourceIssueKey;
  if (context.cloudId && key) {
    try {
      const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=key`);
      const id = res.status === 200 ? ((await res.json()) as { id?: string }).id : undefined;
      if (id) await workItemContext(context.cloudId, id);
    } catch { /* best effort */ }
  }
  return { ok: true };
});

resolver.define('graph.get', async ({ payload, context }: Req<{ promiseId?: string }>) => {
  const id = payload?.promiseId ?? ((await kvs.get(graphKey(context.accountId))) as string | undefined);
  if (!id) throw new Error('No promise selected.');
  await loadForUser(id);
  return buildGraph(id, ((await kvs.get('nexura:site-url')) as string | undefined) ?? null, context.cloudId);
});

resolver.define('activity.since', async ({ payload }: Req<{ id?: number }>) => {
  await ensureSchema();
  return { items: await activitySince(Number(payload.id ?? 0)), latest: await latestActivityId() };
});

resolver.define('insights.get', async () => {
  const [byCustomer, byEpic, pipeline] = await Promise.all([
    promiseStatsAction({ groupBy: 'customer' }),
    promiseStatsAction({ groupBy: 'epic' }),
    (async () => { await ensureSchema(); return pipelineStats(); })(),
  ]);
  return { byCustomer, byEpic, pipeline };
});

resolver.define('stats.get', async () => {
  await ensureSchema();
  return pipelineStats();
});

// ---------------- human decisions ----------------

resolver.define('promise.act', async ({ payload, context }: Req<{ id: string; action: 'confirm' | 'dismiss' | 'mark_resolved' | 'reopen' }>) => {
  const allowed = ['confirm', 'dismiss', 'mark_resolved', 'reopen'];
  if (!allowed.includes(payload.action)) throw new Error('Unknown action.');
  const p = await loadForUser(payload.id);
  const now = new Date().toISOString();
  const actor = context.accountId ?? 'user';
  let next = transitionByUser(p, payload.action, now, actor);
  if (payload.action === 'confirm' || payload.action === 'reopen') {
    // Re-evaluate immediately so a confirmed promise shows its real state.
    await upsertPromise(next);
    await runImpact({ selector: { workItemKeys: next.target.workItemKey ? [next.target.workItemKey] : [], epicKeys: [], versionIds: [] }, actor });
    next = (await getPromise(p.id)) ?? next;
  } else {
    await upsertPromise(next);
  }
  await addActivity({ at: now, kind: `user_${payload.action}`, promise_id: p.id, issue_key: p.sourceIssueKey, actor, summary: `${payload.action.replace('_', ' ')}: "${p.quote.slice(0, 120)}"` });
  await notifyChanged([p.sourceIssueKey], 'user_action');
  return toView(next);
});

resolver.define('promise.draft', async ({ payload }: Req<{ id: string; customerName?: string; agentName?: string }>) => {
  const p = await loadForUser(payload.id);
  const draft = draftCustomerUpdate({
    promise: p,
    ...(payload.customerName ? { customerName: payload.customerName } : {}),
    ...(payload.agentName ? { agentName: payload.agentName } : {}),
  });
  return { ...draft, quote: p.quote };
});

/**
 * Post the human-reviewed update to the customer. Never automatic: the UI requires an explicit
 * confirmation, and any date/version not backed by evidence must be acknowledged first.
 */
resolver.define('promise.send', async ({ payload, context }: Req<{ id: string; body: string; confirmed: boolean; acknowledgeUnverified?: boolean; replyOn?: string }>) => {
  if (payload.confirmed !== true) throw new Error('Sending requires explicit confirmation.');
  const body = String(payload.body ?? '').trim();
  if (body.length < 20) throw new Error('The update is too short to send.');
  if (body.length > 5000) throw new Error('The update is too long.');
  const p = await loadForUser(payload.id);
  const draft = draftCustomerUpdate({ promise: p });
  const unverified = checkDraft(body, p.quote, draft.allowedFacts);
  if (unverified.length && payload.acknowledgeUnverified !== true) {
    return { sent: false, unverified };
  }
  // Reply where the customer asked (their email thread) if this promise was asked about there.
  let target = p.sourceIssueKey;
  if (payload.replyOn && payload.replyOn !== p.sourceIssueKey) {
    const asked = ((await kvs.get(`nexura:inquiry:${payload.replyOn}`)) as string[] | undefined) ?? [];
    if (!asked.includes(p.id)) throw new Error('That ticket did not ask about this promise.');
    await assertCanView(payload.replyOn);
    target = payload.replyOn;
  }
  const isJsm = p.sourceType === 'jsm_reply' || target !== p.sourceIssueKey;
  const res = isJsm
    ? await api.asUser().requestJira(route`/rest/servicedeskapi/request/${target}/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ body, public: true }),
      })
    : await api.asUser().requestJira(route`/rest/api/3/issue/${target}/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          body: { type: 'doc', version: 1, content: body.split(/\n{2,}/).map((para) => ({ type: 'paragraph', content: [{ type: 'text', text: para }] })) },
        }),
      });
  if (res.status >= 300) throw new Error(`Jira refused the reply (${res.status}).`);
  const now = new Date().toISOString();
  const actor = context.accountId ?? 'user';
  const next = transitionByUser(p, 'customer_updated', now, actor);
  await upsertPromise(next);
  await addActivity({ at: now, kind: 'customer_updated', promise_id: p.id, issue_key: target, actor, summary: `Customer updated on ${target}${target !== p.sourceIssueKey ? ` (about the promise on ${p.sourceIssueKey})` : ''}${p.customer.orgName ? ` (${p.customer.orgName})` : ''}.` });
  await notifyChanged([p.sourceIssueKey, target], 'customer_updated');
  return { sent: true, promise: toView(next) };
});

// ---------------- maintenance ----------------

resolver.define('issue.scan', async ({ payload, context }: Req<{ issueKey?: string }>) => {
  const issueKey = payload.issueKey ?? context.extension?.issue?.key;
  if (!issueKey) throw new Error('No issue in context.');
  await assertCanView(issueKey);
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment?maxResults=100&orderBy=created`);
  const body = (await res.json()) as { comments?: { id: string }[] };
  const results = [];
  for (const c of body.comments ?? []) results.push(await ingestComment(issueKey, String(c.id), { force: true }));
  return { scanned: results.length, promises: results.reduce((n, r) => n + r.promises, 0) };
});

resolver.define('issue.review', async ({ payload, context }: Req<{ issueKey?: string }>) => {
  const issueKey = payload.issueKey ?? context.extension?.issue?.key;
  if (!issueKey) throw new Error('No issue in context.');
  await assertCanView(issueKey);
  await reviewTicket(issueKey, { askedBy: context.accountId ?? null });
  return { posted: true };
});

resolver.define('issue.recheck', async ({ payload, context }: Req<{ issueKey?: string }>) => {
  const issueKey = payload.issueKey ?? context.extension?.issue?.key;
  if (!issueKey) throw new Error('No issue in context.');
  await assertCanView(issueKey);
  return runImpact({ selector: { workItemKeys: [issueKey], epicKeys: [issueKey], versionIds: [] }, actor: context.accountId ?? 'user', cause: ['manual re-check'] });
});

resolver.define('settings.get', async () => getSettings());

resolver.define('settings.save', async ({ payload }: Req<Partial<Settings>>) => {
  await assertAdmin();
  return saveSettings(payload);
});

resolver.define('admin.purge', async ({ payload }: Req<{ confirm: string }>) => {
  await assertAdmin();
  if (payload.confirm !== 'DELETE ALL') throw new Error('Type DELETE ALL to confirm.');
  await ensureSchema();
  await purgeAll();
  return { purged: true };
});

resolver.define('assets.probe', async ({ payload }: Req<{ tryWrite?: boolean }>) => {
  await assertAdmin();
  return probeAssets({ tryWrite: payload.tryWrite === true });
});

// ---------------- demo scenario (admins) ----------------
resolver.define('demo.status', async () => ({ state: await demoState() }));
resolver.define('demo.projects', async () => { await assertAdmin(); return demoProjects(); });
resolver.define('demo.load', async ({ payload }: Req<{ supportProject: string; productProject: string }>) => {
  await assertAdmin();
  if (!payload.supportProject || !payload.productProject) throw new Error('Pick a service project and a product project.');
  return { state: await loadDemo(payload.supportProject, payload.productProject) };
});
resolver.define('demo.simulate', async ({ payload }: Req<{ direction: 'break' | 'restore' }>) => {
  await assertAdmin();
  return { state: await simulateDemo(payload.direction === 'restore' ? 'restore' : 'break') };
});
resolver.define('demo.remove', async () => { await assertAdmin(); return removeDemo(); });

registerQuality(resolver);

export const handler = resolver.getDefinitions();
