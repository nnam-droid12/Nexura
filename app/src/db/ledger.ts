/** The promise ledger on Forge SQL. All queries are parameterised. */
import { sql } from '@forge/sql';
import type { ImpactSelector, PromiseState } from '@nexura/core';
import { COLUMNS, fromRow, toRow, type LedgerPromise, type PromiseRow } from './mapping';

const placeholders = (k: number) => Array.from({ length: k }, () => '?').join(', ');

export async function upsertPromise(p: LedgerPromise): Promise<void> {
  const row = toRow(p);
  const cols = COLUMNS.join(', ');
  const updates = COLUMNS.filter((c) => c !== 'id' && c !== 'created_at').map((c) => `${c} = VALUES(${c})`).join(', ');
  await sql
    .prepare(`INSERT INTO promises (${cols}) VALUES (${placeholders(COLUMNS.length)}) ON DUPLICATE KEY UPDATE ${updates}`)
    .bindParams(...COLUMNS.map((c) => row[c]))
    .execute();
}

async function select(where: string, params: unknown[], tail = ''): Promise<LedgerPromise[]> {
  const res = await sql
    .prepare<PromiseRow>(`SELECT ${COLUMNS.join(', ')} FROM promises WHERE ${where} ${tail}`)
    .bindParams(...params)
    .execute();
  return res.rows.map(fromRow);
}

export const getPromise = async (id: string) => (await select('id = ?', [id]))[0] ?? null;

/** Promises made on this issue, or riding on it as a target / epic. */
export const listForIssue = (key: string) =>
  select('source_issue_key = ? OR target_work_item = ? OR target_epic = ?', [key, key, key], 'ORDER BY made_at DESC LIMIT 100');

export const listByComment = (commentId: string) => select('source_comment_id = ?', [commentId]);

export async function findImpacted(sel: ImpactSelector): Promise<LedgerPromise[]> {
  const parts: string[] = [];
  const params: unknown[] = [];
  if (sel.workItemKeys.length) { parts.push(`target_work_item IN (${placeholders(sel.workItemKeys.length)})`); params.push(...sel.workItemKeys); }
  if (sel.epicKeys.length) { parts.push(`target_epic IN (${placeholders(sel.epicKeys.length)})`); params.push(...sel.epicKeys); }
  if (sel.versionIds.length) {
    parts.push(`target_version IN (${placeholders(sel.versionIds.length)})`);
    params.push(...sel.versionIds);
  }
  if (!parts.length) return [];
  return select(`(${parts.join(' OR ')}) AND state IN ('open', 'at_risk', 'broken')`, params, 'LIMIT 500');
}

/** Date-bearing promises that time alone can move (open → at_risk → broken). */
export const listForRecheck = (limit = 200) =>
  select("state IN ('open', 'at_risk') AND promised_date IS NOT NULL", [], `ORDER BY promised_date ASC LIMIT ${Math.floor(limit)}`);

export interface InboxFilter {
  states?: PromiseState[];
  customer?: string;
  owner?: string;
  dueBefore?: string;
  limit?: number;
}

const URGENCY = "CASE state WHEN 'broken' THEN 0 WHEN 'at_risk' THEN 1 WHEN 'needs_confirmation' THEN 2 WHEN 'open' THEN 3 ELSE 4 END";

export async function listInbox(f: InboxFilter): Promise<LedgerPromise[]> {
  const where: string[] = ['1 = 1'];
  const params: unknown[] = [];
  const states = f.states?.length ? f.states : ['broken', 'at_risk', 'needs_confirmation', 'open'];
  where.push(`state IN (${placeholders(states.length)})`);
  params.push(...states);
  if (f.customer) { where.push('customer_org_name = ?'); params.push(f.customer); }
  if (f.owner) { where.push('owner_account_id = ?'); params.push(f.owner); }
  if (f.dueBefore) { where.push('promised_date <= ?'); params.push(f.dueBefore); }
  const limit = Math.min(Math.max(Math.floor(f.limit ?? 100), 1), 300);
  return select(where.join(' AND '), params, `ORDER BY ${URGENCY}, promised_date IS NULL, promised_date ASC, updated_at DESC LIMIT ${limit}`);
}

export const listForCustomer = (org: string) =>
  select('customer_org_name = ?', [org], 'ORDER BY made_at DESC LIMIT 300');

export async function listCustomers(): Promise<{ name: string; total: number; broken: number; atRisk: number }[]> {
  const res = await sql
    .prepare<{ name: string; total: number; broken: number; at_risk: number }>(
      `SELECT customer_org_name AS name, COUNT(*) AS total,
         SUM(CASE WHEN state = 'broken' THEN 1 ELSE 0 END) AS broken,
         SUM(CASE WHEN state = 'at_risk' THEN 1 ELSE 0 END) AS at_risk
       FROM promises WHERE customer_org_name IS NOT NULL AND state <> 'dismissed'
       GROUP BY customer_org_name ORDER BY broken DESC, at_risk DESC, name ASC LIMIT 200`,
    )
    .execute();
  return res.rows.map((r) => ({ name: r.name, total: Number(r.total), broken: Number(r.broken), atRisk: Number(r.at_risk) }));
}

export async function deleteByComment(commentId: string, keepStates: PromiseState[] = ['resolved', 'dismissed', 'kept']): Promise<number> {
  const res = await sql
    .prepare<{ affectedRows: number }>(`DELETE FROM promises WHERE source_comment_id = ? AND state NOT IN (${placeholders(keepStates.length)})`)
    .bindParams(commentId, ...keepStates)
    .execute();
  return Number((res.rows as unknown as { affectedRows?: number }).affectedRows ?? 0);
}

/** Privacy: hard-delete every row derived from a comment (used when the comment is deleted). */
export async function purgeComment(commentId: string): Promise<void> {
  // Activity first: it is found through the promises about to be deleted.
  await sql.prepare('DELETE FROM activity WHERE promise_id IN (SELECT id FROM promises WHERE source_comment_id = ?)').bindParams(commentId).execute();
  await sql.prepare('DELETE FROM promises WHERE source_comment_id = ?').bindParams(commentId).execute();
  await sql.prepare('DELETE FROM processed_comments WHERE comment_id = ?').bindParams(commentId).execute();
}

export async function purgeAll(): Promise<void> {
  await sql.executeRaw('DELETE FROM promises');
  await sql.executeRaw('DELETE FROM processed_comments');
  await sql.executeRaw('DELETE FROM activity');
}

export async function setEpicForWorkItem(workItemKey: string, epicKey: string | null): Promise<void> {
  await sql.prepare('UPDATE promises SET target_epic = ? WHERE target_work_item = ?').bindParams(epicKey, workItemKey).execute();
}

// ---------------- processed comments (dedupe + metrics) ----------------

export interface ProcessedComment {
  comment_id: string;
  issue_key: string;
  text_hash: string;
  prefilter_reason: string;
  extractor_mode: string | null;
  extractor_model: string | null;
  candidates: number;
  promises: number;
  rejected: number;
  input_tokens: number;
  output_tokens: number;
  processed_at: string;
}

export async function getProcessed(commentId: string): Promise<ProcessedComment | null> {
  const res = await sql.prepare<ProcessedComment>('SELECT * FROM processed_comments WHERE comment_id = ?').bindParams(commentId).execute();
  return res.rows[0] ?? null;
}

export async function recordProcessed(p: ProcessedComment): Promise<void> {
  await sql
    .prepare(
      `INSERT INTO processed_comments (comment_id, issue_key, text_hash, prefilter_reason, extractor_mode, extractor_model, candidates, promises, rejected, input_tokens, output_tokens, processed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE text_hash = VALUES(text_hash), prefilter_reason = VALUES(prefilter_reason), extractor_mode = VALUES(extractor_mode),
         extractor_model = VALUES(extractor_model), candidates = VALUES(candidates), promises = VALUES(promises), rejected = VALUES(rejected),
         input_tokens = VALUES(input_tokens), output_tokens = VALUES(output_tokens), processed_at = VALUES(processed_at)`,
    )
    .bindParams(p.comment_id, p.issue_key, p.text_hash, p.prefilter_reason, p.extractor_mode, p.extractor_model, p.candidates, p.promises, p.rejected, p.input_tokens, p.output_tokens, p.processed_at)
    .execute();
}

export async function pipelineStats(): Promise<{ comments: number; screenedOut: number; extracted: number; promises: number; inputTokens: number; outputTokens: number }> {
  const res = await sql
    .prepare<{ comments: number; screened: number; extracted: number; promises: number; itok: number; otok: number }>(
      `SELECT COUNT(*) AS comments,
         SUM(CASE WHEN prefilter_reason <> 'candidate' THEN 1 ELSE 0 END) AS screened,
         SUM(CASE WHEN prefilter_reason = 'candidate' THEN 1 ELSE 0 END) AS extracted,
         COALESCE(SUM(promises), 0) AS promises, COALESCE(SUM(input_tokens), 0) AS itok, COALESCE(SUM(output_tokens), 0) AS otok
       FROM processed_comments`,
    )
    .execute();
  const r = res.rows[0];
  return {
    comments: Number(r?.comments ?? 0), screenedOut: Number(r?.screened ?? 0), extracted: Number(r?.extracted ?? 0),
    promises: Number(r?.promises ?? 0), inputTokens: Number(r?.itok ?? 0), outputTokens: Number(r?.otok ?? 0),
  };
}

// ---------------- activity feed (live updates + audit) ----------------

export interface Activity { id: number; at: string; kind: string; promise_id: string | null; issue_key: string | null; actor: string | null; summary: string | null }

export async function addActivity(a: Omit<Activity, 'id'>): Promise<void> {
  await sql
    .prepare('INSERT INTO activity (at, kind, promise_id, issue_key, actor, summary) VALUES (?, ?, ?, ?, ?, ?)')
    .bindParams(a.at, a.kind, a.promise_id, a.issue_key, a.actor, a.summary?.slice(0, 1024) ?? null)
    .execute();
}

export async function latestActivityId(): Promise<number> {
  const res = await sql.prepare<{ id: number | null }>('SELECT MAX(id) AS id FROM activity').execute();
  return Number(res.rows[0]?.id ?? 0);
}

export async function activitySince(id: number, limit = 50): Promise<Activity[]> {
  const res = await sql
    .prepare<Activity>(`SELECT id, at, kind, promise_id, issue_key, actor, summary FROM activity WHERE id > ? ORDER BY id DESC LIMIT ${Math.floor(limit)}`)
    .bindParams(id)
    .execute();
  return res.rows.map((r) => ({ ...r, id: Number(r.id) }));
}

/** Remove every promise (and its activity) made on these issues. */
export async function deleteBySourceIssues(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const ph = placeholders(keys.length);
  await sql.prepare(`DELETE FROM activity WHERE issue_key IN (${ph})`).bindParams(...keys).execute();
  await sql.prepare(`DELETE FROM promises WHERE source_issue_key IN (${ph})`).bindParams(...keys).execute();
  await sql.prepare(`DELETE FROM processed_comments WHERE issue_key IN (${ph})`).bindParams(...keys).execute();
}
