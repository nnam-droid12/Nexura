/**
 * Comment → ledger. Runs in the comment queue consumer.
 * normalise → pre-filter (most comments stop here, $0) → extract → verify → initial evaluation → persist.
 */
import { kvs } from '@forge/kvs';
import {
  adfToText,
  asksNexura,
  applyEvaluation,
  civilInZone,
  evaluatePromise,
  processComment,
  textHash,
  type StateReason,
} from '@nexura/core';
import * as jira from '../adapters/jira';
import { extractorFor } from '../adapters/llm';
import { addActivity, deleteByComment, getProcessed, recordProcessed, upsertPromise } from '../db/ledger';
import type { LedgerPromise } from '../db/mapping';
import { getSettings, isWatched } from '../settings';
import { notifyChanged } from './notify';
import { ensureSchema } from './schema-guard';
import { SnapshotCache, snapshotFor } from './snapshot';
import { speakOnRecord } from './speak';
import { reviewTicket } from './teammate';
import { briefInquiry } from './inbound';


const ISSUE_KEY = /\b[A-Z][A-Z0-9_]{1,9}-\d+\b/g;

const REASON_TEXT: Record<string, string> = {
  low_confidence: 'the wording is soft',
  hedged: 'the wording is hedged',
  negated: 'the sentence is phrased as a negative',
  target_unresolved: 'it is not clear which work item it depends on',
  date_vague: 'the timing is vague',
  date_ambiguous_date: 'the date format is ambiguous',
  date_unknown_version: 'the version could not be found',
  date_ambiguous_version: 'more than one version matches',
  date_version_has_no_date: 'that version has no release date yet',
  date_no_upcoming_version: 'there is no upcoming release to match',
  date_invalid_date: 'the date is not a real calendar date',
  date_unsupported: 'the timing could not be read',
};

export function confirmReason(reasons: string[]): StateReason {
  // "hedged" already says the wording is soft; don't say it twice.
  const shown = reasons.filter((r) => r !== 'conditional' && !(r === 'low_confidence' && reasons.includes('hedged')));
  const parts = [...new Set(shown.map((r) => REASON_TEXT[r] ?? r.replace(/_/g, ' ')))];
  return { code: 'needs_confirmation', text: `Possible promise. Confirm? (${parts.join('; ') || 'needs review'}).` };
}

async function siteBase(): Promise<string | null> {
  const cached = (await kvs.get('nexura:site-url')) as string | undefined;
  if (cached) return cached;
  const url = await jira.siteUrl();
  if (url) await kvs.set('nexura:site-url', url);
  return url;
}

export interface IngestResult {
  skipped?: string;
  prefilter?: string;
  mode?: string;
  promises: number;
  rejected: number;
}

export async function ingestComment(issueKey: string, commentId: string, opts: { force?: boolean } = {}): Promise<IngestResult> {
  await ensureSchema();
  const settings = await getSettings();
  const ctx = await jira.sourceContext(issueKey);
  if (!ctx) return { skipped: 'issue_not_found', promises: 0, rejected: 0 };
  if (!isWatched(settings, ctx.projectKey)) return { skipped: 'project_not_watched', promises: 0, rejected: 0 };
  const c = await jira.comment(issueKey, commentId);
  if (!c) return { skipped: 'comment_not_found', promises: 0, rejected: 0 };

  const text = adfToText(c.body);
  // 8. Someone asked Nexura on the ticket (the app user is not offered in @-mention/assignee pickers).
  const askedNexura = asksNexura(text);
  const hash = textHash(text);
  const prev = await getProcessed(commentId);
  if (prev && prev.text_hash === hash && !opts.force) return { skipped: 'unchanged', promises: 0, rejected: 0 };
  if (prev) await deleteByComment(commentId); // edited: re-extract; human-handled promises are kept

  const type = c.authorAccountType ?? (await jira.accountType(c.authorAccountId));
  const isInternal = type === 'atlassian' && !settings.excludedAuthors.includes(c.authorAccountId);
  // A customer asks about a commitment on an existing request → Promise brief.
  if (!isInternal && ctx.isServiceDesk && !prev) {
    try { const b = await briefInquiry(issueKey, text); if (b.posted) console.log(`[nexura] brief on ${issueKey}: ${b.matches} match(es)`); } catch (e) { console.warn(`[nexura] brief failed: ${String(e)}`); }
  }
  if (askedNexura && isInternal && !prev) {
    try { await reviewTicket(issueKey, { askedBy: c.authorAccountId }); } catch (e) { console.warn(`[nexura] review failed: ${String(e)}`); }
  }

  const projects = new Set([ctx.projectKey, ...ctx.issue.linkedKeys.map((k) => k.split('-')[0]!)]);
  const versions = (await Promise.all([...projects].map((p) => jira.projectVersions(p)))).flat();
  const mentioned = [...new Set(text.match(ISSUE_KEY) ?? [])].filter((k) => k !== issueKey).slice(0, 5);
  const known = new Set<string>();
  for (const k of mentioned) if (await jira.issueExists(k)) known.add(k);

  const out = await processComment(
    {
      body: c.body,
      author: { accountId: c.authorAccountId, isInternal },
      reporterAccountId: ctx.reporterAccountId,
      isPublic: ctx.isServiceDesk ? c.jsdPublic : null,
      madeAt: c.created,
      timeZone: settings.timeZone,
      issue: ctx.issue,
      knownIssueKeys: known,
      versions,
    },
    extractorFor(settings),
  );

  const now = new Date().toISOString();
  const today = civilInZone(now, settings.timeZone);
  const base = await siteBase();
  const cache = new SnapshotCache();
  const touched = new Set<string>([issueKey]);
  const recorded: LedgerPromise[] = [];

  for (const v of out.promises) {
    const initialReason: StateReason = v.initialState === 'open'
      ? { code: 'recorded', text: 'Promise recorded.' }
      : confirmReason(v.reasons);
    let p: LedgerPromise = {
      id: `${commentId}-${v.quoteOffsets!.start}`,
      siteId: '',
      sourceType: ctx.isServiceDesk ? 'jsm_reply' : 'jira_comment',
      sourceIssueKey: issueKey,
      sourceProjectKey: ctx.projectKey,
      sourceCommentId: commentId,
      ...(base ? { sourceUrl: `${base}/browse/${issueKey}?focusedCommentId=${commentId}` } : {}),
      quote: v.quote!,
      quoteOffsets: v.quoteOffsets!,
      madeBy: c.authorAccountId,
      madeAt: c.created,
      customer: { ...ctx.customer, ...(ctx.reporterAccountId ? { reporterAccountId: ctx.reporterAccountId } : {}) },
      promiseKind: v.promiseKind!,
      promisedBy: v.promisedBy!,
      target: v.target!,
      targetResolution: v.targetResolution!,
      state: v.initialState,
      stateReason: initialReason,
      evidence: [],
      ownerAccountId: c.authorAccountId,
      history: [{ at: now, from: null, to: v.initialState, reason: initialReason, actor: 'nexura' }],
      extractor: { model: out.extraction?.model ?? 'rules', promptVersion: out.extraction?.promptVersion ?? '', confidence: v.confidence },
      createdAt: now,
      updatedAt: now,
      reasons: v.reasons,
    };
    if (p.state === 'open') {
      // A promise can be broken the moment it is made (e.g. "fixed in 3.2" when the fix is already in 3.4).
      const evaluation = evaluatePromise(p, await snapshotFor(p, cache), today, now, { atRiskDays: settings.atRiskDays });
      p = applyEvaluation(p, evaluation, now, 'nexura');
    }
    await upsertPromise(p);
    recorded.push(p);
    if (p.target.workItemKey) touched.add(p.target.workItemKey);
    if (p.target.epicKey) touched.add(p.target.epicKey);
    await addActivity({
      at: now, kind: 'promise_recorded', promise_id: p.id, issue_key: issueKey, actor: c.authorAccountId,
      summary: `${p.state === 'needs_confirmation' ? 'Possible promise' : 'Promise'} on ${issueKey}: "${p.quote.slice(0, 160)}"${p.state !== 'open' && p.state !== 'needs_confirmation' ? ` (${p.state.replace('_', ' ')}: ${p.stateReason.text})` : ''}`,
    });
  }

  await recordProcessed({
    comment_id: commentId,
    issue_key: issueKey,
    text_hash: hash,
    prefilter_reason: out.prefilter.reason,
    extractor_mode: out.extraction ? (out.extraction.degradedFrom ? `${out.extraction.mode}<-${out.extraction.degradedFrom}` : out.extraction.mode) : null,
    extractor_model: out.extraction?.model ?? null,
    candidates: out.prefilter.candidates.length,
    promises: out.promises.length,
    rejected: out.rejected.length,
    input_tokens: out.extraction?.usage?.input_tokens ?? 0,
    output_tokens: out.extraction?.usage?.output_tokens ?? 0,
    processed_at: now,
  });
  try { await speakOnRecord(recorded, settings); } catch (e) { console.warn(`[nexura] speakOnRecord failed: ${String(e)}`); }
  if (out.extraction?.error) console.warn(`[nexura] extractor degraded to rules: ${out.extraction.error}`);
  if (out.promises.length || prev) await notifyChanged([...touched], 'promises_recorded');
  return {
    prefilter: out.prefilter.reason,
    ...(out.extraction ? { mode: out.extraction.mode } : {}),
    promises: out.promises.length,
    rejected: out.rejected.length,
  };
}
