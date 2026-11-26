/**
 * The deterministic promise state machine: "rules decide".
 * Pure functions over plain snapshots. A model never decides whether a promise is broken.
 */
import { compareCivil, daysBetween } from './civil.js';
import type {
  CivilDate,
  CustomerPromise,
  Evidence,
  PromiseState,
  StateReason,
  VersionInfo,
  WorkItemSnapshot,
} from './types.js';

export interface EvaluationSnapshot {
  /** Current state of the target work item (promise.target.workItemKey). */
  workItem?: WorkItemSnapshot | null;
  /** Current state of the parent/epic (promise.target.epicKey). */
  epic?: WorkItemSnapshot | null;
  /** Current state of the promised version (promise.target.versionId / promisedBy.versionId). */
  promisedVersion?: VersionInfo | null;
}

export interface EvaluationConfig {
  /** Days before the deadline at which an unfinished promise becomes at risk. */
  atRiskDays: number;
}

export interface Evaluation {
  state: PromiseState;
  reason: StateReason;
  evidence: Evidence[];
}

export const DEFAULT_CONFIG: EvaluationConfig = { atRiskDays: 5 };

/** Resolutions that mean "this will not be done". Compared case-insensitively. */
export const CANCELLED_RESOLUTIONS = [
  "won't do",
  "won't fix",
  'wont do',
  'wont fix',
  'cancelled',
  'canceled',
  'duplicate',
  'declined',
  'rejected',
  'obsolete',
  'cannot reproduce',
  'not a bug',
  'invalid',
];

/** States that only a human can leave. */
const STICKY: PromiseState[] = ['resolved', 'dismissed', 'needs_confirmation'];

const isCancelled = (w?: WorkItemSnapshot | null) =>
  !!w?.resolution && CANCELLED_RESOLUTIONS.includes(w.resolution.toLowerCase().replace(/’/g, "'"));
const isDone = (w?: WorkItemSnapshot | null) => !!w && w.statusCategory === 'done' && !isCancelled(w);

function versionLabel(v: VersionInfo) {
  return v.releaseDate ? `${v.name} (${v.releaseDate})` : v.name;
}

/** The latest date the target can now be expected, from its due date and its fix versions. */
export function expectedDate(w: WorkItemSnapshot | null | undefined, epic?: WorkItemSnapshot | null): { date: CivilDate; source: string; ref: string } | null {
  const candidates: { date: CivilDate; source: string; ref: string }[] = [];
  if (w?.dueDate) candidates.push({ date: w.dueDate, source: `${w.key} due date`, ref: w.key });
  const dated = (w?.fixVersions ?? []).filter((v) => v.releaseDate);
  if (dated.length) {
    // An item ships in its *earliest* fix version.
    const v = dated.sort((a, b) => compareCivil(a.releaseDate!, b.releaseDate!))[0]!;
    candidates.push({ date: v.releaseDate!, source: `fix version ${v.name}`, ref: w!.key });
  }
  if (!candidates.length && epic?.dueDate) candidates.push({ date: epic.dueDate, source: `epic ${epic.key} due date`, ref: epic.key });
  if (!candidates.length) return null;
  // If both a due date and a release date exist, the item is ready only when both are met.
  return candidates.sort((a, b) => compareCivil(b.date, a.date))[0]!;
}

/**
 * Evaluate a promise against the current plan. `today` is the civil date in the site timezone.
 * `now` is the ISO instant used for evidence timestamps.
 */
export function evaluatePromise(
  promise: Pick<CustomerPromise, 'state' | 'promisedBy' | 'target' | 'promiseKind'>,
  snap: EvaluationSnapshot,
  today: CivilDate,
  now: string,
  config: EvaluationConfig = DEFAULT_CONFIG,
): Evaluation {
  const reason = (code: string, text: string): StateReason => ({ code, text });
  const ev = (e: Omit<Evidence, 'at'>): Evidence => ({ ...e, at: now });
  const keep = (): Evaluation => ({ state: promise.state, reason: reason('unchanged', 'No change.'), evidence: [] });
  if (STICKY.includes(promise.state) || promise.state === 'kept') return keep();

  const w = snap.workItem ?? null;
  const deadline = promise.promisedBy.date;
  const promisedVersionId = promise.promisedBy.versionId ?? promise.target.versionId;

  // ---- broken: the work was cancelled ----
  for (const item of [w, snap.epic ?? null]) {
    if (item && isCancelled(item)) {
      return {
        state: 'broken',
        reason: reason('target_cancelled', `${item.key} was resolved as "${item.resolution}", so this will not be delivered as promised.`),
        evidence: [ev({ type: 'resolved_wont_do', ref: item.key, after: item.resolution ?? null })],
      };
    }
  }

  // ---- version promises ----
  if (promisedVersionId) {
    const pv = snap.promisedVersion ?? null;
    const name = promise.promisedBy.versionName ?? pv?.name ?? `version ${promisedVersionId}`;
    if (w) {
      const inPromised = w.fixVersions.some((v) => v.id === promisedVersionId);
      if (!inPromised && !isDone(w)) {
        const later = w.fixVersions.filter((v) => v.id !== promisedVersionId);
        const after = later.length ? later.map(versionLabel).join(', ') : 'no version';
        return {
          state: 'broken',
          reason: reason(
            later.length ? 'moved_to_other_version' : 'removed_from_version',
            later.length
              ? `${w.key} moved from ${name} to ${after}.`
              : `${w.key} was removed from ${name} and has no new version.`,
          ),
          evidence: [ev({ type: 'fix_version_changed', ref: w.key, before: name, after })],
        };
      }
      if (pv?.released && !isDone(w)) {
        return {
          state: 'broken',
          reason: reason('released_without_fix', `${name} was released but ${w.key} is not done.`),
          evidence: [ev({ type: 'version_released_without_fix', ref: `version:${pv.id}`, after: 'released' })],
        };
      }
      if (pv?.released && isDone(w)) {
        return {
          state: 'kept',
          reason: reason('shipped_in_version', `${w.key} is done and shipped in ${name}.`),
          evidence: [ev({ type: 'version_released', ref: `version:${pv.id}`, after: 'released' }), ev({ type: 'work_done', ref: w.key })],
        };
      }
    }
    if (pv?.releaseDate && deadline && compareCivil(pv.releaseDate, deadline) > 0) {
      return {
        state: 'broken',
        reason: reason('version_slipped', `${name} moved from ${deadline} to ${pv.releaseDate}.`),
        evidence: [ev({ type: 'version_release_date_changed', ref: `version:${pv.id}`, before: deadline, after: pv.releaseDate })],
      };
    }
    if (pv && !pv.releaseDate && !pv.released && deadline) {
      return {
        state: 'at_risk',
        reason: reason('version_unscheduled', `${name} no longer has a release date.`),
        evidence: [ev({ type: 'version_release_date_changed', ref: `version:${pv.id}`, before: deadline, after: null })],
      };
    }
  }

  // ---- kept: done on or before the deadline ----
  if (isDone(w) && !promisedVersionId) {
    const doneOn = w!.resolutionDate ? w!.resolutionDate.slice(0, 10) : today;
    if (!deadline || compareCivil(doneOn, deadline) <= 0) {
      return {
        state: 'kept',
        reason: reason('done_on_time', deadline ? `${w!.key} was done on ${doneOn}, on or before ${deadline}.` : `${w!.key} is done.`),
        evidence: [ev({ type: 'work_done', ref: w!.key, after: doneOn })],
      };
    }
    return {
      state: 'broken',
      reason: reason('done_late', `${w!.key} was done on ${doneOn}, after the promised ${deadline}.`),
      evidence: [ev({ type: 'work_done', ref: w!.key, before: deadline, after: doneOn })],
    };
  }

  if (!deadline) return keep();

  // ---- broken: the plan now lands after the deadline ----
  if (!isDone(w)) {
    const exp = expectedDate(w, snap.epic);
    if (exp && compareCivil(exp.date, deadline) > 0) {
      const type: Evidence['type'] = exp.source.startsWith('fix version') ? 'fix_version_changed' : 'due_date_changed';
      return {
        state: 'broken',
        reason: reason('plan_later_than_promise', `The ${exp.source} is now ${exp.date}, after the promised ${deadline}.`),
        evidence: [ev({ type, ref: exp.ref, before: deadline, after: exp.date })],
      };
    }
    if (compareCivil(today, deadline) > 0) {
      return {
        state: 'broken',
        reason: reason('deadline_passed', `The promised date ${deadline} has passed and ${w?.key ?? 'the work'} is not done.`),
        evidence: [ev({ type: 'deadline_passed', ref: w?.key ?? 'target', after: deadline })],
      };
    }
  }

  // ---- at risk ----
  const left = daysBetween(today, deadline);
  if (left <= config.atRiskDays && !isDone(w)) {
    return {
      state: 'at_risk',
      reason: reason('deadline_near', `${left === 0 ? 'Due today' : `${left} day${left === 1 ? '' : 's'} left`} and ${w?.key ?? 'the work'} is not done.`),
      evidence: [ev({ type: 'deadline_near', ref: w?.key ?? 'target', after: deadline })],
    };
  }
  if (w?.flagged || snap.epic?.flagged) {
    const k = w?.flagged ? w.key : snap.epic!.key;
    return { state: 'at_risk', reason: reason('flagged', `${k} is flagged as blocked.`), evidence: [ev({ type: 'manual', ref: k, after: 'flagged' })] };
  }

  return { state: 'open', reason: reason('on_track', `On track for ${deadline}.`), evidence: [] };
}

/** Apply an evaluation, appending history only on a real transition. */
export function applyEvaluation<P extends Pick<CustomerPromise, 'state' | 'stateReason' | 'evidence' | 'history' | 'updatedAt'>>(
  promise: P,
  evaluation: Evaluation,
  now: string,
  actor: string,
): P {
  if (evaluation.state === promise.state) return promise;
  return {
    ...promise,
    state: evaluation.state,
    stateReason: evaluation.reason,
    evidence: [...promise.evidence, ...evaluation.evidence.map((e) => ({ ...e, actor: e.actor ?? actor }))],
    history: [...promise.history, { at: now, from: promise.state, to: evaluation.state, reason: evaluation.reason, actor }],
    updatedAt: now,
  };
}

/** Human actions. */
export function transitionByUser<P extends Pick<CustomerPromise, 'state' | 'stateReason' | 'history' | 'updatedAt' | 'evidence'>>(
  promise: P,
  action: 'confirm' | 'dismiss' | 'mark_resolved' | 'customer_updated' | 'reopen',
  now: string,
  actor: string,
): P {
  const map: Record<typeof action, { to: PromiseState; code: string; text: string }> = {
    confirm: { to: 'open', code: 'confirmed_by_user', text: 'Confirmed as a promise.' },
    dismiss: { to: 'dismissed', code: 'dismissed_by_user', text: 'Marked as not a promise.' },
    mark_resolved: { to: 'resolved', code: 'handled_by_user', text: 'Marked as handled.' },
    customer_updated: { to: 'resolved', code: 'customer_updated', text: 'The customer was sent an update.' },
    reopen: { to: 'open', code: 'reopened_by_user', text: 'Reopened.' },
  };
  const t = map[action];
  if (promise.state === t.to) return promise;
  const reason = { code: t.code, text: t.text };
  return {
    ...promise,
    state: t.to,
    stateReason: reason,
    evidence: action === 'customer_updated' ? [...promise.evidence, { type: 'customer_updated' as const, ref: 'reply', at: now, actor }] : promise.evidence,
    history: [...promise.history, { at: now, from: promise.state, to: t.to, reason, actor }],
    updatedAt: now,
  };
}
