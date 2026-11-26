import { describe, expect, it } from 'vitest';
import { applyEvaluation, evaluatePromise, expectedDate, transitionByUser } from '../src/stateMachine.js';
import type { CustomerPromise, VersionInfo, WorkItemSnapshot } from '../src/types.js';

const NOW = '2026-11-25T12:00:00Z';
const TODAY = '2026-11-25';
const V32: VersionInfo = { id: '32', name: '3.2', releaseDate: '2026-12-15', released: false };
const V34: VersionInfo = { id: '34', name: '3.4', releaseDate: '2027-03-01', released: false };

const item = (over: Partial<WorkItemSnapshot> = {}): WorkItemSnapshot => ({
  key: 'PROD-12',
  statusCategory: 'indeterminate',
  resolution: null,
  dueDate: null,
  fixVersions: [],
  parentKey: 'PROD-1',
  ...over,
});

type P = Pick<CustomerPromise, 'state' | 'promisedBy' | 'target' | 'promiseKind'>;
const datePromise = (date: string, over: Partial<P> = {}): P => ({
  state: 'open',
  promiseKind: 'date',
  promisedBy: { raw: 'x', date },
  target: { workItemKey: 'PROD-12', epicKey: 'PROD-1' },
  ...over,
});
const versionPromise = (over: Partial<P> = {}): P => ({
  state: 'open',
  promiseKind: 'version',
  promisedBy: { raw: 'in the 3.2 release', date: '2026-12-15', versionId: '32', versionName: '3.2' },
  target: { workItemKey: 'PROD-12', versionId: '32' },
  ...over,
});

describe('hero scenario: epic moves Q1 → Q2', () => {
  const promise = datePromise('2027-03-31', { promiseKind: 'quarter', promisedBy: { raw: 'ships in Q1', date: '2027-03-31', quarter: '2027-Q1' } });
  it('open while the epic targets Q1', () => {
    const e = evaluatePromise(promise, { workItem: item(), epic: item({ key: 'PROD-1', dueDate: '2027-03-20' }) }, TODAY, NOW);
    expect(e.state).toBe('open');
  });
  it('broken when the epic due date moves into Q2, with before/after evidence', () => {
    const e = evaluatePromise(promise, { workItem: item(), epic: item({ key: 'PROD-1', dueDate: '2027-06-15' }) }, TODAY, NOW);
    expect(e.state).toBe('broken');
    expect(e.reason.code).toBe('plan_later_than_promise');
    expect(e.reason.text).toBe('The epic PROD-1 due date is now 2027-06-15, after the promised 2027-03-31.');
    expect(e.evidence[0]).toMatchObject({ type: 'due_date_changed', ref: 'PROD-1', before: '2027-03-31', after: '2027-06-15', at: NOW });
  });
  it("the work item's own date beats the epic's", () => {
    const e = evaluatePromise(promise, { workItem: item({ dueDate: '2027-03-01' }), epic: item({ key: 'PROD-1', dueDate: '2027-06-15' }) }, TODAY, NOW);
    expect(e.state).toBe('open');
  });
});

describe('version promises', () => {
  it('fix version moved 3.2 → 3.4 is broken', () => {
    const e = evaluatePromise(versionPromise(), { workItem: item({ fixVersions: [V34] }), promisedVersion: V32 }, TODAY, NOW);
    expect(e.state).toBe('broken');
    expect(e.reason.code).toBe('moved_to_other_version');
    expect(e.evidence[0]).toMatchObject({ type: 'fix_version_changed', before: '3.2', after: '3.4 (2027-03-01)' });
  });
  it('removed from the version with no replacement is broken', () => {
    const e = evaluatePromise(versionPromise(), { workItem: item({ fixVersions: [] }), promisedVersion: V32 }, TODAY, NOW);
    expect(e.reason.code).toBe('removed_from_version');
  });
  it('version released without the fix is broken', () => {
    const e = evaluatePromise(versionPromise(), { workItem: item({ fixVersions: [V32] }), promisedVersion: { ...V32, released: true } }, '2026-12-15', NOW);
    expect(e.reason.code).toBe('released_without_fix');
  });
  it('version released with the fix done is kept', () => {
    const e = evaluatePromise(versionPromise(), { workItem: item({ statusCategory: 'done', resolution: 'Done', fixVersions: [V32] }), promisedVersion: { ...V32, released: true } }, '2026-12-15', NOW);
    expect(e.state).toBe('kept');
  });
  it('version release date slipped past the promised date is broken', () => {
    const e = evaluatePromise(versionPromise(), { workItem: item({ fixVersions: [{ ...V32, releaseDate: '2027-01-10' }] }), promisedVersion: { ...V32, releaseDate: '2027-01-10' } }, TODAY, NOW);
    expect(e.reason.code).toBe('version_slipped');
    expect(e.evidence[0]).toMatchObject({ before: '2026-12-15', after: '2027-01-10' });
  });
  it('version lost its release date → at risk', () => {
    const e = evaluatePromise(versionPromise(), { workItem: item({ fixVersions: [{ ...V32, releaseDate: null }] }), promisedVersion: { ...V32, releaseDate: null } }, TODAY, NOW);
    expect(e.state).toBe('at_risk');
  });
  it('done but not yet released stays open', () => {
    const e = evaluatePromise(versionPromise(), { workItem: item({ statusCategory: 'done', resolution: 'Done', fixVersions: [V32] }), promisedVersion: V32 }, TODAY, NOW);
    expect(e.state).toBe('open');
  });
  it('fix done but moved out of the version is not broken (it shipped)', () => {
    const e = evaluatePromise(versionPromise(), { workItem: item({ statusCategory: 'done', resolution: 'Done', fixVersions: [V34] }), promisedVersion: V32 }, TODAY, NOW);
    expect(e.state).not.toBe('broken');
  });
});

describe('date promises', () => {
  it('kept when done on or before the deadline', () => {
    const e = evaluatePromise(datePromise('2026-11-27'), { workItem: item({ statusCategory: 'done', resolution: 'Done', resolutionDate: '2026-11-26T09:00:00Z' }) }, TODAY, NOW);
    expect(e.state).toBe('kept');
  });
  it('broken when done after the deadline', () => {
    const e = evaluatePromise(datePromise('2026-11-27'), { workItem: item({ statusCategory: 'done', resolution: 'Done', resolutionDate: '2026-11-30T09:00:00Z' }) }, '2026-11-30', NOW);
    expect(e.reason.code).toBe('done_late');
  });
  it('broken when the due date moves past the deadline', () => {
    const e = evaluatePromise(datePromise('2026-12-31'), { workItem: item({ dueDate: '2027-01-15' }) }, TODAY, NOW);
    expect(e.reason.code).toBe('plan_later_than_promise');
  });
  it('broken when the fix version releases after the deadline', () => {
    const e = evaluatePromise(datePromise('2026-12-31'), { workItem: item({ fixVersions: [V34] }) }, TODAY, NOW);
    expect(e.evidence[0]?.type).toBe('fix_version_changed');
  });
  it('"by Friday" breaks on Saturday even if nothing changed', () => {
    const p = datePromise('2026-11-27');
    expect(evaluatePromise(p, { workItem: item() }, '2026-11-27', NOW).state).toBe('at_risk');
    const sat = evaluatePromise(p, { workItem: item() }, '2026-11-28', NOW);
    expect(sat.state).toBe('broken');
    expect(sat.reason.code).toBe('deadline_passed');
  });
  it('at risk within the configured window, open outside it', () => {
    const p = datePromise('2026-11-30');
    expect(evaluatePromise(p, { workItem: item() }, TODAY, NOW).state).toBe('at_risk'); // 5 days
    expect(evaluatePromise(p, { workItem: item() }, TODAY, NOW, { atRiskDays: 3 }).state).toBe('open');
  });
  it('at risk when the work item or epic is flagged', () => {
    const e = evaluatePromise(datePromise('2027-03-31'), { workItem: item(), epic: item({ key: 'PROD-1', flagged: true }) }, TODAY, NOW);
    expect(e.reason.code).toBe('flagged');
  });
  it('no deadline and not done → unchanged', () => {
    const e = evaluatePromise({ ...datePromise('x'), promisedBy: { raw: 'soon' } }, { workItem: item() }, TODAY, NOW);
    expect(e.state).toBe('open');
  });
});

describe('cancelled work', () => {
  it.each(["Won't Do", "Won’t Fix", 'Duplicate', 'Cancelled'])('resolution %s → broken', (resolution) => {
    const e = evaluatePromise(datePromise('2027-03-31'), { workItem: item({ statusCategory: 'done', resolution }) }, TODAY, NOW);
    expect(e.state).toBe('broken');
    expect(e.reason.code).toBe('target_cancelled');
  });
  it('cancelled epic breaks promises on its children', () => {
    const e = evaluatePromise(datePromise('2027-03-31'), { workItem: item(), epic: item({ key: 'PROD-1', statusCategory: 'done', resolution: "Won't Do" }) }, TODAY, NOW);
    expect(e.reason.text).toContain('PROD-1');
  });
});

describe('sticky states and transitions', () => {
  it.each(['resolved', 'dismissed', 'needs_confirmation', 'kept'] as const)('%s is not changed by rules', (state) => {
    const e = evaluatePromise(datePromise('2026-11-01', { state }), { workItem: item() }, TODAY, NOW);
    expect(e.state).toBe(state);
  });

  const full = {
    state: 'open' as const,
    stateReason: { code: 'x', text: 'x' },
    evidence: [],
    history: [],
    updatedAt: 'then',
  };
  it('applyEvaluation appends history and evidence only on change', () => {
    const e = evaluatePromise(datePromise('2026-11-20'), { workItem: item() }, TODAY, NOW);
    const next = applyEvaluation(full, e, NOW, 'nexura');
    expect(next.state).toBe('broken');
    expect(next.history).toEqual([{ at: NOW, from: 'open', to: 'broken', reason: e.reason, actor: 'nexura' }]);
    expect(next.evidence).toHaveLength(1);
    expect(applyEvaluation(next, e, NOW, 'nexura')).toBe(next);
  });
  it('a customer update resolves the promise and records evidence', () => {
    const next = transitionByUser({ ...full, state: 'broken' }, 'customer_updated', NOW, 'agent-1');
    expect(next.state).toBe('resolved');
    expect(next.evidence.at(-1)).toMatchObject({ type: 'customer_updated', actor: 'agent-1' });
    expect(next.history.at(-1)).toMatchObject({ from: 'broken', to: 'resolved', actor: 'agent-1' });
  });
  it('confirming a possible promise opens it', () => {
    expect(transitionByUser({ ...full, state: 'needs_confirmation' }, 'confirm', NOW, 'a').state).toBe('open');
  });
});

describe('expectedDate', () => {
  it('earliest fix version, latest of due date vs release', () => {
    expect(expectedDate(item({ fixVersions: [V34, V32] }))).toEqual({ date: '2026-12-15', source: 'fix version 3.2', ref: 'PROD-12' });
    expect(expectedDate(item({ fixVersions: [V32], dueDate: '2027-01-05' }))?.date).toBe('2027-01-05');
    expect(expectedDate(item())).toBeNull();
  });
});
