/** Trigger and consumer entry points. Triggers stay tiny: validate, enqueue, return. */
import { Queue, type AsyncEvent } from '@forge/events';
import { describeIssueChange, impactOfIssueChange, normaliseIssueChange, type ChangelogItem } from '@nexura/core';
import { purgeComment, setEpicForWorkItem } from './db/ledger';
import { ensureSchema } from './service/schema-guard';
import { runMigrations } from './db/schema';
import { ingestComment } from './service/ingest';
import { runImpact, runRecheck, type ImpactJob } from './service/impact';
import { notifyChanged } from './service/notify';

const comments = new Queue({ key: 'nexura-comments' });
const impact = new Queue({ key: 'nexura-impact' });
const migrate = new Queue({ key: 'nexura-migrate' });

interface JiraEvent {
  eventType?: string;
  selfGenerated?: boolean;
  atlassianId?: string;
  timestamp?: string | number;
  issue?: { key?: string; id?: string };
  comment?: { id?: string };
  changelog?: { items?: ChangelogItem[] };
  version?: { id?: string | number; name?: string };
}

const at = (e: JiraEvent) => (e.timestamp ? new Date(Number(e.timestamp)).toISOString() : new Date().toISOString());

// ---------------- triggers ----------------

export async function onComment(event: JiraEvent): Promise<void> {
  const issueKey = event.issue?.key;
  const commentId = event.comment?.id;
  if (!issueKey || !commentId) return;
  await comments.push({ body: { issueKey, commentId: String(commentId), at: at(event) } });
}

export async function onCommentDeleted(event: JiraEvent): Promise<void> {
  const commentId = event.comment?.id;
  if (!commentId) return;
  await ensureSchema();
  await purgeComment(String(commentId)); // privacy: nothing derived from a deleted comment survives
  if (event.issue?.key) await notifyChanged([event.issue.key], 'comment_deleted');
}

export async function onIssueUpdated(event: JiraEvent): Promise<void> {
  const issueKey = event.issue?.key;
  if (!issueKey) return;
  const change = normaliseIssueChange(issueKey, event.changelog?.items);
  if (!change.relevant) return;
  if (change.parent) {
    await ensureSchema();
    await setEpicForWorkItem(issueKey, change.parent.to);
  }
  const job: ImpactJob = { selector: impactOfIssueChange(change), changedIssueKey: issueKey, actor: event.atlassianId ?? null, cause: describeIssueChange(change), at: at(event) };
  await impact.push({ body: job as unknown as Record<string, unknown> });
}

export async function onVersion(event: JiraEvent): Promise<void> {
  const id = event.version?.id;
  if (id === undefined || id === null) return;
  const job: ImpactJob = { versionId: String(id), actor: event.atlassianId ?? null, cause: [`version ${event.version?.name ?? id} ${String(event.eventType ?? '').split(':')[2] ?? 'changed'}`], at: at(event) };
  await impact.push({ body: job as unknown as Record<string, unknown> });
}

export async function onLifecycle(): Promise<void> {
  await migrate.push({ body: { reason: 'lifecycle' } });
}

export async function recheck(): Promise<void> {
  const r = await runRecheck();
  console.log(`[nexura] recheck: ${r.checked} checked, ${r.changed.length} changed`);
}

// ---------------- consumers ----------------

export async function commentConsumer(event: AsyncEvent): Promise<void> {
  const { issueKey, commentId } = event.body as { issueKey: string; commentId: string };
  const r = await ingestComment(issueKey, commentId);
  console.log(`[nexura] comment ${issueKey}/${commentId}: ${JSON.stringify(r)}`);
}

export async function impactConsumer(event: AsyncEvent): Promise<void> {
  const r = await runImpact(event.body as unknown as ImpactJob);
  console.log(`[nexura] impact: ${r.checked} checked, ${r.changed.length} changed ${JSON.stringify(r.changed)}`);
}

export async function migrateConsumer(): Promise<void> {
  const r = await runMigrations();
  console.log(`[nexura] migrations: ${r.applied.join(', ')}`);
}
