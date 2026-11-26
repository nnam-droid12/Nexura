import { describe, expect, it } from 'vitest';
import { applyHypothetical, simulate } from '../src/whatif.js';
import type { EvaluationSnapshot } from '../src/stateMachine.js';
import type { CustomerPromise, WorkItemSnapshot } from '../src/types.js';

const NOW = '2026-11-26T12:00:00Z';
const TODAY = '2026-11-26';
const item = (over: Partial<WorkItemSnapshot> = {}): WorkItemSnapshot => ({ key: 'PLAT-2', statusCategory: 'new', fixVersions: [], parentKey: 'PLAT-1', ...over });
const epic = (due: string) => item({ key: 'PLAT-1', dueDate: due, parentKey: null });

type P = Pick<CustomerPromise, 'id' | 'state' | 'promisedBy' | 'target' | 'promiseKind' | 'quote' | 'customer' | 'sourceIssueKey'>;
const promise = (id: string, customer: string, date: string, over: Partial<P> = {}): P => ({
  id, state: 'open', promiseKind: 'quarter', quote: `${customer} quote`, customer: { orgName: customer }, sourceIssueKey: `ENGS-${id}`,
  promisedBy: { raw: 'in Q1', date }, target: { workItemKey: 'PLAT-2', epicKey: 'PLAT-1' }, ...over,
});

describe('what-if on the hero epic', () => {
  const snap: EvaluationSnapshot = { workItem: item(), epic: epic('2027-03-12'), promisedVersion: null };
  const rows = [
    { promise: promise('1', 'Northwind Logistics', '2027-03-31'), snapshot: snap },
    { promise: promise('2', 'Acme Health', '2027-03-31'), snapshot: snap },
    { promise: promise('3', 'Brightline Retail', '2027-03-31'), snapshot: snap },
    { promise: promise('4', 'Acme Health', '2027-06-30'), snapshot: snap }, // promised Q2: survives a May date
  ];

  it('moving the epic to 21 May breaks exactly the three Q1 promises, nothing is written', () => {
    const r = simulate(rows, { issueKey: 'PLAT-1', dueDate: '2027-05-21' }, TODAY, NOW);
    expect(r.wouldBreak.map((x) => x.customer)).toEqual(['Northwind Logistics', 'Acme Health', 'Brightline Retail']);
    expect(r.wouldBreak[0]!.reason).toBe('The epic PLAT-1 due date is now 2027-05-21, after the promised 2027-03-31.');
    expect(r.unaffected).toBe(1);
    expect(r.customersAffected).toEqual(['Northwind Logistics', 'Acme Health', 'Brightline Retail']);
    expect(rows[0]!.promise.state).toBe('open');
  });

  it('a small slip inside the quarter breaks nothing', () => {
    const r = simulate(rows, { issueKey: 'PLAT-1', dueDate: '2027-03-25' }, TODAY, NOW);
    expect(r.wouldBreak).toEqual([]);
    expect(r.unaffected).toBe(4);
  });

  it('cancelling the epic breaks every promise on it', () => {
    const r = simulate(rows, { issueKey: 'PLAT-1', resolution: "Won't Do" }, TODAY, NOW);
    expect(r.wouldBreak).toHaveLength(4);
  });

  it('pulling a broken plan back in recovers the promises', () => {
    const late: EvaluationSnapshot = { workItem: item(), epic: epic('2027-05-21'), promisedVersion: null };
    const r = simulate([{ promise: promise('1', 'Northwind Logistics', '2027-03-31', { state: 'broken' }), snapshot: late }], { issueKey: 'PLAT-1', dueDate: '2027-03-12' }, TODAY, NOW);
    expect(r.wouldRecover).toHaveLength(1);
  });

  it('resolved and dismissed promises are never reported', () => {
    const r = simulate([{ promise: promise('9', 'Acme Health', '2027-03-31', { state: 'resolved' }), snapshot: snap }], { issueKey: 'PLAT-1', dueDate: '2027-05-21' }, TODAY, NOW);
    expect(r.wouldBreak).toEqual([]);
  });
});

describe('what-if on versions', () => {
  const v32 = { id: '32', name: '3.2', releaseDate: '2026-12-15', released: false };
  const snap: EvaluationSnapshot = { workItem: item({ fixVersions: [v32] }), epic: null, promisedVersion: v32 };
  const versionPromise = promise('5', 'Acme Health', '2026-12-15', { promiseKind: 'version', promisedBy: { raw: 'in 3.2', date: '2026-12-15', versionId: '32', versionName: '3.2' }, target: { workItemKey: 'PLAT-2', versionId: '32' } });

  it('slipping release 3.2 by a month breaks the version promise', () => {
    const r = simulate([{ promise: versionPromise, snapshot: snap }], { version: { id: '32', releaseDate: '2027-01-15' } }, TODAY, NOW);
    expect(r.wouldBreak[0]?.reason).toBe('3.2 moved from 2026-12-15 to 2027-01-15.');
  });

  it('moving the work item to another version breaks it', () => {
    const r = simulate([{ promise: versionPromise, snapshot: snap }], { issueKey: 'PLAT-2', fixVersion: { id: '34', name: '3.4', releaseDate: '2027-03-09', released: false } }, TODAY, NOW);
    expect(r.wouldBreak[0]?.reason).toBe('PLAT-2 moved from 3.2 to 3.4 (2027-03-09).');
  });

  it('applyHypothetical leaves the original snapshot untouched', () => {
    const before = JSON.stringify(snap);
    applyHypothetical(snap, { issueKey: 'PLAT-2', dueDate: '2030-01-01', version: { id: '32', releaseDate: '2030-01-01' } });
    expect(JSON.stringify(snap)).toBe(before);
  });
});
