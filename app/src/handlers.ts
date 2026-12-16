/** Trigger and consumer entry points. Triggers stay tiny: validate, enqueue, return. */
import { Queue, type AsyncEvent } from '@forge/events';
import { runMigrations } from './db/schema';
import { reportPersonalData } from './service/privacy';

const migrate = new Queue({ key: 'nexura-migrate' });
const work = new Queue({ key: 'nexura-teammate' });

type Job = { kind: 'escape'; issueKey: string } | { kind: 'task'; issueKey: string } | { kind: 'reply'; issueKey: string; commentId: string } | { kind: 'bootstrap'; spec: string };

interface JiraEvent { issue?: { key?: string }; comment?: { id?: string }; changelog?: { items?: { field?: string; fieldId?: string }[] } }

const push = (job: Job, delayInSeconds?: number) => work.push({
  body: job as unknown as Record<string, unknown>,
  ...(delayInSeconds ? { delayInSeconds } : {}),
  // One analysis per complaint at a time, so two events never create the containment tasks twice.
  ...(job.kind === 'escape' ? { concurrency: { key: `escape-${job.issueKey}`, limit: 1 } } : {}),
});

/** Queue the analysis of a request Nexura created itself: Jira's own event is ignored (ignoreSelf). */
export const queueAnalysis = (issueKey: string) => push({ kind: 'escape', issueKey });

/** A new request, for example a customer's email. The short delay lets Jira attach the photos first. */
export async function onIssueCreated(event: JiraEvent): Promise<void> {
  if (event.issue?.key) await push({ kind: 'escape', issueKey: event.issue.key }, 3);
}

export async function onIssueUpdated(event: JiraEvent): Promise<void> {
  const issueKey = event.issue?.key;
  if (!issueKey) return;
  const fields = (event.changelog?.items ?? []).map((i) => String(i.field ?? i.fieldId ?? '').toLowerCase());
  if (fields.includes('status')) await push({ kind: 'task', issueKey });
  if (fields.includes('description') || fields.includes('summary')) await push({ kind: 'escape', issueKey });
}

/** A comment, e.g. the customer's email reply: Nexura reads stock figures from it. */
export async function onCommented(event: JiraEvent): Promise<void> {
  if (event.issue?.key && event.comment?.id) await push({ kind: 'reply', issueKey: event.issue.key, commentId: event.comment.id });
}

export async function onLifecycle(): Promise<void> {
  await migrate.push({ body: { reason: 'lifecycle' } });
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

export async function teammateConsumer(event: AsyncEvent): Promise<void> {
  const job = event.body as unknown as Job;
  if (job.kind === 'bootstrap') {
    const { runBootstrap } = await import('./service/bootstrap');
    await runBootstrap(job.spec);
    return;
  }
  if (job.kind === 'reply') {
    const { readCustomerReply } = await import('./service/escape');
    const r = await readCustomerReply(job.issueKey, job.commentId);
    if (r.status === 'updated') console.log(`[nexura] ${job.issueKey}: customer reply read, line stop ${r.state}`);
    return;
  }
  if (job.kind === 'task') {
    const { onContainmentTaskChanged, onComplaintResolved } = await import('./service/escape');
    const r = await onContainmentTaskChanged(job.issueKey);
    if (r.escape) console.log(`[nexura] containment task ${job.issueKey}: ${JSON.stringify(r)}`);
    const c = await onComplaintResolved(job.issueKey);
    if (c.status !== 'skip' && c.status !== 'open') console.log(`[nexura] ${job.issueKey} resolved: closure letter ${c.status}`);
    return;
  }
  if (job.kind !== 'escape') return;
  const { getSettings, isQualityProject } = await import('./settings');
  if (!isQualityProject(await getSettings(), job.issueKey.split('-')[0]!)) return;
  const { analyseComplaint } = await import('./service/escape');
  const r = await analyseComplaint(job.issueKey);
  console.log(`[nexura] escape ${job.issueKey}: ${JSON.stringify(r)}`);
}

export async function migrateConsumer(): Promise<void> {
  const r = await runMigrations();
  console.log(`[nexura] migrations: ${r.applied.join(', ')}`);
}
