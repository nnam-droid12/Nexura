/** Fetch the plan snapshot a promise is evaluated against, with a per-run cache. */
import type { EvaluationSnapshot, VersionInfo, WorkItemSnapshot } from '@nexura/core';
import * as jira from '../adapters/jira';
import type { LedgerPromise } from '../db/mapping';

export class SnapshotCache {
  private items = new Map<string, Promise<WorkItemSnapshot | null>>();
  private versions = new Map<string, Promise<VersionInfo | null>>();
  item(key: string) {
    if (!this.items.has(key)) this.items.set(key, jira.workItemSnapshot(key));
    return this.items.get(key)!;
  }
  version(id: string) {
    if (!this.versions.has(id)) this.versions.set(id, jira.version(id));
    return this.versions.get(id)!;
  }
}

export async function snapshotFor(p: Pick<LedgerPromise, 'target' | 'promisedBy'>, cache: SnapshotCache): Promise<EvaluationSnapshot> {
  const workItem = p.target.workItemKey ? await cache.item(p.target.workItemKey) : null;
  const epicKey = p.target.epicKey ?? workItem?.parentKey ?? null;
  const epic = epicKey ? await cache.item(epicKey) : null;
  const versionId = p.promisedBy.versionId ?? p.target.versionId;
  const promisedVersion = versionId ? await cache.version(versionId) : null;
  return { workItem, epic, promisedVersion };
}
