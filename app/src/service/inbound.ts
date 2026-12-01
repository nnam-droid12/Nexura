/**
 * Inbound: a customer asks about a commitment (new emailed request or a customer comment).
 * Nexura finds the matching recorded promises for that customer, checks them against the plan,
 * and posts an internal "Promise brief" with recommended actions. Deterministic matching; never guesses.
 */
import api, { route } from '@forge/api';
import { asksAboutCommitment, briefNote, matchInquiry, textHash, type BriefMatch } from '@nexura/core';
import * as jira from '../adapters/jira';
import { addActivity, listInbox } from '../db/ledger';
import type { LedgerPromise } from '../db/mapping';
import { getSettings } from '../settings';
import { ensureSchema } from './schema-guard';
import { noteLinks, postComment } from './speak';
import { kvs } from '@forge/kvs';

async function summaryOf(key: string, cache: Map<string, string>): Promise<string> {
  if (cache.has(key)) return cache.get(key)!;
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=summary`, { headers: { Accept: 'application/json' } });
  const s = res.status === 200 ? String(((await res.json()) as { fields?: { summary?: string } }).fields?.summary ?? '') : '';
  cache.set(key, s);
  return s;
}

export interface BriefResult { posted: boolean; reason: string; matches?: number }

export async function briefInquiry(issueKey: string, message: string): Promise<BriefResult> {
  await ensureSchema();
  const settings = await getSettings();
  if (!settings.notes.brief) return { posted: false, reason: 'disabled' };
  if (!asksAboutCommitment(message)) return { posted: false, reason: 'not_a_commitment_question' };
  const onceKey = `nexura:said:brief:${issueKey}:${textHash(message)}`;
  if (await kvs.get(onceKey)) return { posted: false, reason: 'already_briefed' };
  const ctx = await jira.sourceContext(issueKey);
  if (!ctx?.isServiceDesk) return { posted: false, reason: 'not_a_service_project' };

  const customer = ctx.customer.orgName ?? null;
  const promises: LedgerPromise[] = customer
    ? (await listInbox({ customer, states: ['broken', 'at_risk', 'open', 'needs_confirmation', 'kept', 'resolved'], limit: 50 })).filter((p) => p.sourceIssueKey !== issueKey)
    : [];
  const cache = new Map<string, string>();
  const candidates = [];
  for (const p of promises) {
    const titles = [];
    if (p.target.workItemKey) titles.push(await summaryOf(p.target.workItemKey, cache));
    if (p.target.epicKey) titles.push(await summaryOf(p.target.epicKey, cache));
    titles.push(await summaryOf(p.sourceIssueKey, cache));
    candidates.push({ id: p.id, text: `${p.quote}. ${titles.join('. ')}` });
  }
  const ranked = matchInquiry(message, candidates);
  // Only promises still worth discussing; kept/resolved ones are listed only when they are the best match.
  const byId = new Map(promises.map((p) => [p.id, p]));
  const matches: BriefMatch[] = ranked.slice(0, 5).map((m) => ({ promise: byId.get(m.id)!, matchedOn: m.matchedOn }));
  const open = promises.filter((p) => ['broken', 'at_risk', 'open', 'needs_confirmation'].includes(p.state));

  if (matches.length) await kvs.set(`nexura:inquiry:${issueKey}`, matches.map((m) => m.promise.id));
  const ok = await postComment(issueKey, briefNote(customer, matches, open, await noteLinks()), true);
  if (!ok) return { posted: false, reason: 'comment_failed' };
  await kvs.set(onceKey, new Date().toISOString());
  await addActivity({
    at: new Date().toISOString(), kind: 'brief', promise_id: matches[0]?.promise.id ?? null, issue_key: issueKey, actor: 'nexura',
    summary: customer
      ? `${customer} asked about a commitment on ${issueKey}: ${matches.length ? `${matches.length} matching promise(s), ${matches[0]!.promise.state.replace('_', ' ')}` : 'no recorded promise matches'}.`
      : `A customer asked about a commitment on ${issueKey}, but is not in an organization.`,
  });
  return { posted: true, reason: 'briefed', matches: matches.length };
}

/** For a newly created request: brief only when the reporter is a customer (not an internal agent). */
export async function briefNewRequest(issueKey: string): Promise<BriefResult> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,reporter`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return { posted: false, reason: 'issue_not_found' };
  const body = (await res.json()) as { fields?: { summary?: string; description?: unknown; reporter?: { accountId?: string; accountType?: string } } };
  const reporterType = body.fields?.reporter?.accountType ?? (body.fields?.reporter?.accountId ? await jira.accountType(body.fields.reporter.accountId) : null);
  if (reporterType === 'atlassian' || reporterType === 'app') return { posted: false, reason: 'reporter_is_internal' };
  const { adfToText } = await import('@nexura/core');
  const text = `${body.fields?.summary ?? ''}\n${adfToText(body.fields?.description as never)}`;
  return briefInquiry(issueKey, text);
}
