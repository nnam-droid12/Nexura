/**
 * What-if: "If PLAT-33510 moves to 21 May, which promises break?"
 * The same deterministic state machine, run against a hypothetical plan. Nothing is written.
 */
import { evaluatePromise, type EvaluationConfig, type EvaluationSnapshot } from './stateMachine.js';
import type { CivilDate, CustomerPromise, PromiseState, VersionInfo, WorkItemSnapshot } from './types.js';

export interface HypotheticalChange {
  /** The issue being changed (an epic or a work item). */
  issueKey?: string;
  /** New due date for that issue (`null` clears it). */
  dueDate?: CivilDate | null;
  /** Replace that issue's fix versions with this one (`null` removes all). */
  fixVersion?: VersionInfo | null;
  /** New resolution for that issue, e.g. "Won't Do". */
  resolution?: string | null;
  /** A version being moved: new release date for it. */
  version?: { id: string; releaseDate: CivilDate | null };
}

export function applyHypothetical(snap: EvaluationSnapshot, change: HypotheticalChange): EvaluationSnapshot {
  const patchItem = (w: WorkItemSnapshot | null | undefined): WorkItemSnapshot | null | undefined => {
    if (!w) return w;
    let next = w;
    if (change.issueKey && w.key === change.issueKey) {
      next = { ...next };
      if (change.dueDate !== undefined) next.dueDate = change.dueDate;
      if (change.fixVersion !== undefined) next.fixVersions = change.fixVersion ? [change.fixVersion] : [];
      if (change.resolution !== undefined) {
        next.resolution = change.resolution;
        next.statusCategory = change.resolution ? 'done' : next.statusCategory;
      }
    }
    if (change.version) {
      const v = change.version;
      next = { ...next, fixVersions: next.fixVersions.map((fv) => (fv.id === v.id ? { ...fv, releaseDate: v.releaseDate } : fv)) };
    }
    return next;
  };
  const promisedVersion = snap.promisedVersion && change.version && snap.promisedVersion.id === change.version.id
    ? { ...snap.promisedVersion, releaseDate: change.version.releaseDate }
    : snap.promisedVersion;
  return { workItem: patchItem(snap.workItem) ?? null, epic: patchItem(snap.epic) ?? null, promisedVersion: promisedVersion ?? null };
}

export interface WhatIfRow {
  id: string;
  customer: string | null;
  quote: string;
  sourceIssueKey: string;
  promised: string;
  now: PromiseState;
  would: PromiseState;
  reason: string;
}

export interface WhatIfResult {
  wouldBreak: WhatIfRow[];
  wouldBeAtRisk: WhatIfRow[];
  wouldRecover: WhatIfRow[];
  unaffected: number;
  customersAffected: string[];
}

type P = Pick<CustomerPromise, 'id' | 'state' | 'promisedBy' | 'target' | 'promiseKind' | 'quote' | 'customer' | 'sourceIssueKey'>;

export function simulate(
  promises: { promise: P; snapshot: EvaluationSnapshot }[],
  change: HypotheticalChange,
  today: CivilDate,
  now: string,
  config?: EvaluationConfig,
): WhatIfResult {
  const res: WhatIfResult = { wouldBreak: [], wouldBeAtRisk: [], wouldRecover: [], unaffected: 0, customersAffected: [] };
  for (const { promise, snapshot } of promises) {
    // Simulate from the promise's live state, so sticky human states (resolved, dismissed) stay out of it.
    const current = evaluatePromise(promise, snapshot, today, now, config);
    const hypo = evaluatePromise({ ...promise, state: current.state === 'broken' || current.state === 'at_risk' ? 'open' : promise.state }, applyHypothetical(snapshot, change), today, now, config);
    const row: WhatIfRow = {
      id: promise.id,
      customer: promise.customer.orgName ?? null,
      quote: promise.quote,
      sourceIssueKey: promise.sourceIssueKey,
      promised: promise.promisedBy.versionName ? `version ${promise.promisedBy.versionName}` : (promise.promisedBy.date ?? promise.promisedBy.raw),
      now: current.state,
      would: hypo.state,
      reason: hypo.reason.text,
    };
    if (hypo.state === 'broken' && current.state !== 'broken') res.wouldBreak.push(row);
    else if (hypo.state === 'at_risk' && current.state !== 'at_risk' && current.state !== 'broken') res.wouldBeAtRisk.push(row);
    else if ((current.state === 'broken' || current.state === 'at_risk') && hypo.state === 'open') res.wouldRecover.push(row);
    else res.unaffected++;
  }
  res.customersAffected = [...new Set([...res.wouldBreak, ...res.wouldBeAtRisk].map((r) => r.customer).filter((c): c is string => !!c))];
  return res;
}
