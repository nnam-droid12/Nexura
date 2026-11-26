import { describe, expect, it } from 'vitest';
import { checkDraft, draftCustomerUpdate, formatCivil } from '../src/drafting.js';
import { describeIssueChange, impactOfIssueChange, impactOfVersionChange, normaliseIssueChange } from '../src/events.js';
import type { CustomerPromise } from '../src/types.js';

describe('normaliseIssueChange (shapes recorded on the dev site)', () => {
  it('fix version change arrives as separate add/remove items; missing toString is not Object.prototype.toString', () => {
    // As logged: [{field:'Fix Version', to:'10001', toString:'Beta'}, {field:'Fix Version', from:'10000', fromString:'Alpha'}] — no toString key on the second.
    const items = JSON.parse('[{"field":"Fix Version","fieldId":"fixVersions","from":null,"fromString":null,"to":"10001","toString":"Beta"},{"field":"Fix Version","fieldId":"fixVersions","from":"10000","fromString":"Alpha"}]');
    const c = normaliseIssueChange('PLAT-1', items);
    expect(c.fixVersions).toEqual({ added: [{ id: '10001', name: 'Beta' }], removed: [{ id: '10000', name: 'Alpha' }] });
    expect(c.relevant).toBe(true);
  });
  it('due date, status, resolution, parent', () => {
    const c = normaliseIssueChange('PLAT-1', [
      { field: 'duedate', fieldId: 'duedate', from: null, to: '2026-12-18', toString: '2026-12-18 00:00:00.0' },
      { field: 'resolution', fieldId: 'resolution', to: '10000', toString: 'Done' },
      { field: 'status', fieldId: 'status', from: '10000', fromString: 'To Do', to: '10001', toString: 'Done' },
      { field: 'IssueParentAssociation', from: '10001', fromString: 'PROD-1', to: '10002', toString: 'PROD-2' },
    ]);
    expect(c.dueDate).toEqual({ from: null, to: '2026-12-18' });
    expect(c.resolution).toEqual({ from: null, to: 'Done' });
    expect(c.status).toEqual({ from: 'To Do', to: 'Done' });
    expect(c.parent).toEqual({ from: 'PROD-1', to: 'PROD-2' });
    expect(describeIssueChange(c)).toEqual(['due date — → 2026-12-18', 'status To Do → Done', 'resolution — → Done', 'parent PROD-1 → PROD-2']);
  });
  it('irrelevant edits (comments, summary) are not relevant', () => {
    expect(normaliseIssueChange('PLAT-1', [{ field: 'Comment', fromString: 'x' }, { field: 'summary', fieldId: 'summary' }]).relevant).toBe(false);
    expect(normaliseIssueChange('PLAT-1', null).relevant).toBe(false);
  });
  it('impact selectors', () => {
    const c = normaliseIssueChange('PROD-1', [{ fieldId: 'fixVersions', from: '32', fromString: '3.2', to: '34', toString: '3.4' }]);
    expect(impactOfIssueChange(c)).toEqual({ workItemKeys: ['PROD-1'], epicKeys: ['PROD-1'], versionIds: ['34', '32'] });
    expect(impactOfVersionChange('32')).toEqual({ workItemKeys: [], epicKeys: [], versionIds: ['32'] });
  });
});

type P = DraftP;
type DraftP = Pick<CustomerPromise, 'quote' | 'madeAt' | 'state' | 'stateReason' | 'evidence' | 'promisedBy' | 'promiseKind'>;
const base = (over: Partial<P> = {}): P => ({
  quote: 'That feature ships in Q1.',
  madeAt: '2026-11-10T09:00:00Z',
  state: 'broken',
  stateReason: { code: 'plan_later_than_promise', text: '…' },
  evidence: [{ type: 'due_date_changed', ref: 'PROD-1', before: '2027-03-31', after: '2027-06-15', at: '2026-11-25T14:02:00Z' }],
  promisedBy: { raw: 'in Q1', date: '2027-03-31', quarter: '2027-Q1' },
  promiseKind: 'quarter',
  ...over,
});

describe('draftCustomerUpdate', () => {
  it('quotes what we said, gives the evidenced new date, never sends', () => {
    const d = draftCustomerUpdate({ promise: base(), customerName: 'Dana', agentName: 'Sam' });
    expect(d.situation).toBe('new_date');
    expect(d.body).toBe(
      'Hi Dana,\n\nOn 10 November 2026 we told you: "That feature ships in Q1."\n\n' +
      'I want to be upfront with you: the plan has changed, and that date no longer holds. The current plan has it landing by 15 June 2027.\n\n' +
      "I'll keep you posted the moment anything changes. Sorry for the change of plans, and thanks for your patience.\n\nSam",
    );
    expect(checkDraft(d.body, base().quote, d.allowedFacts)).toEqual([]);
  });
  it('cancelled work says so plainly', () => {
    const d = draftCustomerUpdate({ promise: base({ stateReason: { code: 'target_cancelled', text: '' }, evidence: [{ type: 'resolved_wont_do', ref: 'PROD-12', after: "Won't Do", at: 'x' }] }) });
    expect(d.situation).toBe('cancelled');
    expect(d.body).toContain('no longer planned');
    expect(d.body.startsWith('Hi there,')).toBe(true);
  });
  it('version moves name the new version and its date', () => {
    const d = draftCustomerUpdate({ promise: base({ quote: 'Fixed in the 3.2 release.', promisedBy: { raw: 'in the 3.2 release', date: '2026-12-15', versionName: '3.2', versionId: '32' }, evidence: [{ type: 'fix_version_changed', ref: 'PROD-12', before: '3.2', after: '3.4 (2027-03-01)', at: 'x' }] }) });
    expect(d.situation).toBe('new_version');
    expect(d.body).toContain("It's now planned for 3.4, currently scheduled for 1 March 2027.");
  });
  it('no evidenced date → says there is no confirmed date (never invents one)', () => {
    const d = draftCustomerUpdate({ promise: base({ evidence: [{ type: 'fix_version_changed', ref: 'PROD-12', before: '3.2', after: 'no version', at: 'x' }] }) });
    expect(d.situation).toBe('no_new_date');
    expect(d.body).toContain("We don't have a confirmed new date yet.");
  });
  it('at risk is a heads-up, not an apology', () => {
    const d = draftCustomerUpdate({ promise: base({ state: 'at_risk', stateReason: { code: 'deadline_near', text: '' } }) });
    expect(d.body).toContain('at risk');
    expect(d.body).toContain('by 31 March 2027');
  });
  it('checkDraft catches an invented date in an edited or AI-polished draft', () => {
    const d = draftCustomerUpdate({ promise: base() });
    const edited = d.body.replace('15 June 2027', '1 May 2027');
    expect(checkDraft(edited, base().quote, d.allowedFacts)).toEqual(['1 May 2027']);
    expect(checkDraft(d.body + ' We will also ship it next week.', base().quote, d.allowedFacts)).toEqual(['next week']);
  });
  it('formatCivil', () => expect(formatCivil('2027-01-03')).toBe('3 January 2027'));
});
