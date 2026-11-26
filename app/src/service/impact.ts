/**
 * Plan change → affected promises → deterministic re-evaluation.
 * Runs in the impact queue consumer, the hourly re-check, and "Re-check now".
 */
import { applyEvaluation, civilInZone, evaluatePromise, type ImpactSelector } from '@nexura/core';
import * as jira from '../adapters/jira';
import { addActivity, findImpacted, listForRecheck, upsertPromise } from '../db/ledger';
import type { LedgerPromise } from '../db/mapping';
import { getSettings } from '../settings';
import { notifyChanged } from './notify';
import { ensureSchema } from './schema-guard';
import { SnapshotCache, snapshotFor } from './snapshot';
import { speakOnChange, type Transition } from './speak';

export interface ImpactJob {
  selector?: ImpactSelector;
  /** For version events: the consumer expands the version into the issues it contains. */
  versionId?: string;
  /** accountId of whoever made the change (event.atlassianId). */
  actor?: string | null;
  /** The issue that changed (epic/work item), where the PM impact comment goes. */
  changedIssueKey?: string | null;
  /** Human description of the change, e.g. "fix version 3.2 → 3.4". */
  cause?: string[];
  at?: string;
}

export interface ImpactResult { checked: number; changed: { id: string; from: string; to: string; reason: string }[] }

async function reevaluate(promises: LedgerPromise[], actor: string, cause: string[] | undefined, changedIssueKey?: string | null): Promise<ImpactResult> {
  const settings = await getSettings();
  const now = new Date().toISOString();
  const today = civilInZone(now, settings.timeZone);
  const cache = new SnapshotCache();
  const changed: ImpactResult['changed'] = [];
  const touched = new Set<string>();
  const transitions: Transition[] = [];
  for (const p of promises) {
    const evaluation = evaluatePromise(p, await snapshotFor(p, cache), today, now, { atRiskDays: settings.atRiskDays });
    // applyEvaluation stamps the actor (the person who changed the plan) on the new evidence.
    const next = applyEvaluation(p, evaluation, now, actor);
    if (next === p) continue;
    await upsertPromise(next);
    transitions.push({ before: p, after: next });
    changed.push({ id: p.id, from: p.state, to: next.state, reason: next.stateReason.text });
    touched.add(p.sourceIssueKey);
    if (p.target.workItemKey) touched.add(p.target.workItemKey);
    if (p.target.epicKey) touched.add(p.target.epicKey);
    await addActivity({
      at: now, kind: `state_${next.state}`, promise_id: p.id, issue_key: p.sourceIssueKey, actor,
      summary: `${p.customer.orgName ? `${p.customer.orgName}: ` : ''}${p.state.replace('_', ' ')} → ${next.state.replace('_', ' ')}. ${next.stateReason.text}${cause?.length ? ` (change: ${cause.join('; ')})` : ''}`,
    });
  }
  if (changed.length) await notifyChanged([...touched], 'states_changed');
  try { await speakOnChange(transitions, settings, { changedIssueKey: changedIssueKey ?? null, actor, cause: cause ?? [] }); } catch (e) { console.warn(`[nexura] speakOnChange failed: ${String(e)}`); }
  return { checked: promises.length, changed };
}

export async function runImpact(job: ImpactJob): Promise<ImpactResult> {
  await ensureSchema();
  const selector: ImpactSelector = job.selector ?? { workItemKeys: [], epicKeys: [], versionIds: [] };
  if (job.versionId) {
    selector.versionIds = [...new Set([...selector.versionIds, job.versionId])];
    // A version slip also moves date promises whose work item ships in that version.
    selector.workItemKeys = [...new Set([...selector.workItemKeys, ...(await jira.issuesInVersion(job.versionId))])];
  }
  const promises = await findImpacted(selector);
  return reevaluate(promises, job.actor ?? 'jira', job.cause, job.changedIssueKey ?? null);
}

/** Time alone breaks promises: "by Friday" is broken on Saturday even if nothing changed. */
export async function runRecheck(): Promise<ImpactResult> {
  await ensureSchema();
  return reevaluate(await listForRecheck(), 'nexura', ['scheduled re-check']);
}
