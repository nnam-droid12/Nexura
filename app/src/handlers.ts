/** Trigger and consumer entry points. Triggers stay tiny: validate, enqueue, return. */
import { Queue, type AsyncEvent } from '@forge/events';
import { describeIssueChange, impactOfIssueChange, normaliseIssueChange, type ChangelogItem } from '@nexura/core';
import { purgeComment, setEpicForWorkItem } from './db/ledger';
import { ensureSchema } from './service/schema-guard';
import { runMigrations } from './db/schema';
import { ingestComment } from './service/ingest';
import { runImpact, runRecheck, type ImpactJob } from './service/impact';
import { reportPersonalData } from './service/privacy';
import { notifyChanged } from './service/notify';
import { appAccountId, issueKeyFromId, retargetAfterLink, reviewTicket } from './service/teammate';

const comments = new Queue({ key: 'nexura-comments' });
const impact = new Queue({ key: 'nexura-impact' });
const migrate = new Queue({ key: 'nexura-migrate' });
const teammate = new Queue({ key: 'nexura-teammate' });

type TeammateJob = { kind: 'task'; issueKey: string } | { kind: 'bootstrap'; spec: string } | { kind: 'escape'; issueKey: string } | { kind: 'brief'; issueKey: string } | { kind: 'retarget'; issueIds: string[]; issueKeys?: string[] } | { kind: 'review'; issueKey: string; askedBy?: string | null; handBackTo?: string | null };

interface JiraEvent {
  eventType?: string;
  selfGenerated?: boolean;
  atlassianId?: string;
  timestamp?: string | number;
  issue?: { key?: string; id?: string };
  comment?: { id?: string };
  changelog?: { items?: ChangelogItem[] };
  version?: { id?: string | number; name?: string };
  mentionedAccountIds?: string[];
  issueLink?: { sourceIssueId?: string | number; destinationIssueId?: string | number };
  sourceIssueId?: string | number;
  destinationIssueId?: string | number;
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
  // 8. Assigned to Nexura → review the ticket and hand it back.
  const assign = (event.changelog?.items ?? []).find((i) => String(i.field ?? i.fieldId ?? '').toLowerCase() === 'assignee');
  if (assign) {
    const me = await appAccountId();
    const to = Object.prototype.hasOwnProperty.call(assign, 'to') ? (assign.to as string | null) : null;
    if (me && to === me) {
      const from = Object.prototype.hasOwnProperty.call(assign, 'from') ? (assign.from as string | null) : null;
      const job: TeammateJob = { kind: 'review', issueKey, askedBy: event.atlassianId ?? null, handBackTo: from ?? event.atlassianId ?? null };
      await teammate.push({ body: job as unknown as Record<string, unknown> });
    }
  }
  // 3. A link was added on this issue (Jira records it as a 'Link' change): maybe the work item Nexura asked for.
  if ((event.changelog?.items ?? []).some((i) => ['link', 'issuelinks'].includes(String(i.field ?? i.fieldId ?? '').toLowerCase()))) {
    const job: TeammateJob = { kind: 'retarget', issueIds: [], issueKeys: [issueKey] };
    await teammate.push({ body: job as unknown as Record<string, unknown> });
  }
  // A containment task moved: maybe containment is complete.
  if ((event.changelog?.items ?? []).some((i) => String(i.field ?? i.fieldId ?? '').toLowerCase() === 'status')) {
    const job: TeammateJob = { kind: 'task', issueKey };
    await teammate.push({ body: job as unknown as Record<string, unknown> });
  }
  // Quality complaint edited (e.g. lot number added): re-analyse. The consumer skips unchanged text.
  if ((event.changelog?.items ?? []).some((i) => ['description', 'summary'].includes(String(i.field ?? i.fieldId ?? '').toLowerCase()))) {
    const job: TeammateJob = { kind: 'escape', issueKey };
    await teammate.push({ body: job as unknown as Record<string, unknown> });
  }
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

/** A new request (e.g. a customer email): if the customer asks about a commitment, brief the agent. */
export async function onIssueCreated(event: JiraEvent): Promise<void> {
  const issueKey = event.issue?.key;
  if (!issueKey) return;
  const job: TeammateJob = { kind: 'brief', issueKey };
  await teammate.push({ body: job as unknown as Record<string, unknown>, delayInSeconds: 3 });
}

/** 8. "@Nexura" in a comment → review. */
export async function onMention(event: JiraEvent): Promise<void> {
  const issueKey = event.issue?.key;
  if (!issueKey || !event.mentionedAccountIds?.length) return;
  const me = await appAccountId();
  if (!me || !event.mentionedAccountIds.includes(me)) return;
  const job: TeammateJob = { kind: 'review', issueKey, askedBy: event.atlassianId ?? null };
  await teammate.push({ body: job as unknown as Record<string, unknown> });
}

/** 3. A link was added: maybe it is the work item Nexura asked for. */
export async function onIssueLink(event: JiraEvent): Promise<void> {
  // Recorded payload: sourceIssueId / destinationIssueId at the top level.
  const ids = [event.sourceIssueId ?? event.issueLink?.sourceIssueId, event.destinationIssueId ?? event.issueLink?.destinationIssueId].filter((x) => x !== undefined && x !== null).map(String);
  if (!ids.length) return;
  const job: TeammateJob = { kind: 'retarget', issueIds: ids };
  await teammate.push({ body: job as unknown as Record<string, unknown> });
}

export async function onLifecycle(): Promise<void> {
  await migrate.push({ body: { reason: 'lifecycle' } });
}

export async function recheck(): Promise<void> {
  const r = await runRecheck();
  console.log(`[nexura] recheck: ${r.checked} checked, ${r.changed.length} changed`);
}

/** Every 5 minutes: customer clocks on open quality escapes (due soon / overdue alerts). */
export async function clocks(): Promise<void> {
  const { maybeBootstrap } = await import('./service/bootstrap');
  await maybeBootstrap();
  const { checkClocks } = await import('./service/escape');
  const r = await checkClocks();
  if (r.checked) console.log(`[nexura] clocks: ${r.checked} open escapes, ${r.alerts} alerts`);
}

export async function privacyReport(): Promise<void> {
  const r = await reportPersonalData();
  console.log(`[nexura] personal data report: ${r.reported} accounts reported, ${r.closed} closed and erased`);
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

export async function teammateConsumer(event: AsyncEvent): Promise<void> {
  const job = event.body as unknown as TeammateJob;
  if (job.kind === 'task') {
    const { onContainmentTaskChanged } = await import('./service/escape');
    const r = await onContainmentTaskChanged(job.issueKey);
    if (r.escape) console.log(`[nexura] containment task ${job.issueKey}: ${JSON.stringify(r)}`);
    return;
  }
  if (job.kind === 'bootstrap') {
    const { runBootstrap } = await import('./service/bootstrap');
    await runBootstrap(job.spec);
    return;
  }
  if (job.kind === 'escape' || job.kind === 'brief') {
    const { getSettings, isQualityProject } = await import('./settings');
    if (isQualityProject(await getSettings(), job.issueKey.split('-')[0]!)) {
      const { analyseComplaint } = await import('./service/escape');
      const r = await analyseComplaint(job.issueKey);
      console.log(`[nexura] escape ${job.issueKey}: ${JSON.stringify(r)}`);
      return;
    }
    if (job.kind === 'escape') return;
  }
  if (job.kind === 'brief') {
    const { briefNewRequest } = await import('./service/inbound');
    const { getSettings, isWatched } = await import('./settings');
    if (!isWatched(await getSettings(), job.issueKey.split('-')[0]!)) return;
    const r = await briefNewRequest(job.issueKey);
    console.log(`[nexura] brief new request ${job.issueKey}: ${JSON.stringify(r)}`);
    return;
  }
  if (job.kind === 'review') {
    await reviewTicket(job.issueKey, { askedBy: job.askedBy ?? null, ...(job.handBackTo !== undefined ? { handBackTo: job.handBackTo } : {}) });
    console.log(`[nexura] review posted on ${job.issueKey}`);
  } else {
    const keys = [...(job.issueKeys ?? []), ...(await Promise.all(job.issueIds.map(issueKeyFromId))).filter((k): k is string => !!k)];
    const n = await retargetAfterLink(keys);
    console.log(`[nexura] retarget after link ${keys.join(',')}: ${n} promise(s) updated`);
  }
}

export async function migrateConsumer(): Promise<void> {
  const r = await runMigrations();
  console.log(`[nexura] migrations: ${r.applied.join(', ')}`);
}
