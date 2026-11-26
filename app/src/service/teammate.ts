/**
 * Nexura as a teammate on the ticket.
 *  3. Follow-up: when the work item Nexura asked for gets linked, it starts tracking against it.
 *  8. @Nexura in a comment, or assigning the ticket to Nexura → a promise review note.
 *     On assignment Nexura hands the ticket back to whoever had it, like a colleague would.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { applyEvaluation, civilInZone, evaluatePromise, resolveTarget, reviewNote, trackingNote } from '@nexura/core';
import * as jira from '../adapters/jira';
import { addActivity, listForIssue, listInbox, upsertPromise } from '../db/ledger';
import type { LedgerPromise } from '../db/mapping';
import { getSettings } from '../settings';
import { notifyChanged } from './notify';
import { ensureSchema } from './schema-guard';
import { SnapshotCache, snapshotFor } from './snapshot';
import { noteLinks, postComment } from './speak';

/** The Nexura app user's accountId (who our notes are posted as). */
export async function appAccountId(): Promise<string | null> {
  const cached = (await kvs.get('nexura:app-account')) as string | undefined;
  if (cached) return cached;
  const res = await api.asApp().requestJira(route`/rest/api/3/myself`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return null;
  const me = (await res.json()) as { accountId?: string };
  if (me.accountId) await kvs.set('nexura:app-account', me.accountId);
  return me.accountId ?? null;
}

export async function issueKeyFromId(id: string | number): Promise<string | null> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${String(id)}?fields=key`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return null;
  return ((await res.json()) as { key?: string }).key ?? null;
}

// ---------------- 3. follow-up after a link is added ----------------
export async function retargetAfterLink(issueKeys: string[]): Promise<number> {
  await ensureSchema();
  const settings = await getSettings();
  const links = await noteLinks();
  const now = new Date().toISOString();
  const today = civilInZone(now, settings.timeZone);
  const cache = new SnapshotCache();
  let updated = 0;
  for (const key of [...new Set(issueKeys)]) {
    const candidates = (await listForIssue(key)).filter((p) =>
      p.sourceIssueKey === key &&
      ['open', 'needs_confirmation', 'at_risk', 'broken'].includes(p.state) &&
      (p.targetResolution === 'unresolved' || p.targetResolution === 'same_issue' || p.reasons.includes('target_unresolved')));
    if (!candidates.length) continue;
    const ctx = await jira.sourceContext(key);
    if (!ctx) continue;
    for (const p of candidates) {
      const { target, targetResolution } = resolveTarget({ issue: ctx.issue, candidate: { quote: p.quote, confidence: p.extractor.confidence } }, p.quote, p.promisedBy);
      if (targetResolution === p.targetResolution && target.workItemKey === p.target.workItemKey) continue;
      if (targetResolution === 'unresolved') continue;
      const reasons = p.reasons.filter((r) => r !== 'target_unresolved');
      let next: LedgerPromise = { ...p, target, targetResolution, reasons, updatedAt: now };
      if (p.state === 'needs_confirmation' && reasons.filter((r) => r !== 'conditional').length === 0) {
        next = { ...next, state: 'open', stateReason: { code: 'target_linked', text: `Now tracking against ${target.workItemKey}.` }, history: [...p.history, { at: now, from: p.state, to: 'open', reason: { code: 'target_linked', text: `Linked to ${target.workItemKey}.` }, actor: 'nexura' }] };
      }
      if (next.state !== 'needs_confirmation') {
        next = applyEvaluation(next, evaluatePromise(next, await snapshotFor(next, cache), today, now, { atRiskDays: settings.atRiskDays }), now, 'nexura');
      }
      await upsertPromise(next);
      updated++;
      await addActivity({ at: now, kind: 'target_linked', promise_id: p.id, issue_key: key, actor: 'nexura', summary: `Now tracking "${p.quote.slice(0, 100)}" against ${target.workItemKey}${target.epicKey ? ` (epic ${target.epicKey})` : ''}.` });
      if (settings.notes.askMissing) await postComment(key, trackingNote(next, links), next.sourceType === 'jsm_reply');
    }
    if (updated) await notifyChanged([key], 'target_linked');
  }
  return updated;
}

// ---------------- 8. promise review on @mention or assignment ----------------
export async function reviewTicket(issueKey: string, opts: { askedBy?: string | null; handBackTo?: string | null } = {}): Promise<void> {
  await ensureSchema();
  const links = await noteLinks();
  const onTicket = await listForIssue(issueKey);
  const ctx = onTicket[0] ? null : await jira.sourceContext(issueKey);
  const customer = onTicket.find((p) => p.customer.orgName)?.customer.orgName ?? ctx?.customer.orgName ?? null;
  const others = customer ? await listInbox({ customer, states: ['broken', 'at_risk', 'open', 'needs_confirmation'], limit: 30 }) : [];
  const ticketPromises = onTicket.filter((p) => p.sourceIssueKey === issueKey);
  const isJsm = ticketPromises[0] ? ticketPromises[0].sourceType === 'jsm_reply' : !!ctx?.isServiceDesk;
  await postComment(issueKey, reviewNote(issueKey, ticketPromises, others, links, opts.askedBy ?? null), isJsm);
  await addActivity({ at: new Date().toISOString(), kind: 'review', promise_id: null, issue_key: issueKey, actor: opts.askedBy ?? 'nexura', summary: `Promise review posted on ${issueKey}.` });
  if (opts.handBackTo !== undefined) {
    // Like a colleague: done reviewing, hand the ticket back.
    await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/assignee`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: opts.handBackTo ?? null }),
    });
  }
}
