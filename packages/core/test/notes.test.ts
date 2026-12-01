import { describe, expect, it } from 'vitest';
import { adfPlain, changeNote, coachNote, confirmNote, pmImpactNote, recordedNote, type NotePromise } from '../src/notes.js';

const LINKS = { site: 'https://acme.atlassian.net', nexura: 'https://acme.atlassian.net/jira/apps/x/y' };
const base = (over: Partial<NotePromise> = {}): NotePromise => ({
  id: 'c1-0',
  quote: 'The new bulk export engine ships in Q1',
  madeBy: 'agent-1',
  madeAt: '2026-11-26T14:20:00Z',
  customer: { orgName: 'Northwind Logistics' },
  promisedBy: { raw: 'in Q1', date: '2027-03-31', quarter: '2027-Q1' },
  target: { workItemKey: 'PLAT-33513', epicKey: 'PLAT-33510' },
  state: 'open',
  stateReason: { code: 'on_track', text: 'On track for 2027-03-31.' },
  evidence: [],
  sourceIssueKey: 'ENGS-30',
  ...over,
});

const json = (d: unknown) => JSON.stringify(d);

describe('recorded note (1)', () => {
  it('summarises what was promised and what it depends on, in an info panel', () => {
    const d = recordedNote([base()], LINKS);
    const text = adfPlain(d);
    expect(text).toContain('Promise recorded • by Nexura');
    expect(text).toContain('“The new bulk export engine ships in Q1” — Northwind Logistics · promised 31 March 2027, from “in Q1” · depends on PLAT-33513 → epic PLAT-33510 · On track');
    expect(json(d)).toContain('"panelType":"info"');
    expect(json(d)).toContain('https://acme.atlassian.net/browse/PLAT-33510');
  });
  it('pluralises', () => expect(adfPlain(recordedNote([base(), base({ id: 'c1-9' })]))).toContain('2 promises recorded'));
});

describe('ask for what is missing (4)', () => {
  it('mentions the promise maker and asks for the work item when the target is unresolved', () => {
    const d = confirmNote(base({ state: 'needs_confirmation', reasons: ['target_unresolved'] }));
    expect(json(d)).toContain('"type":"mention","attrs":{"id":"agent-1"}');
    expect(adfPlain(d)).toContain('Which work item does it depend on?');
  });
  it('asks for timing when the date is vague', () => {
    expect(adfPlain(confirmNote(base({ reasons: ['date_vague'] })))).toContain('When should the customer expect it?');
  });
  it('asks for confirmation when wording is hedged', () => {
    const text = adfPlain(confirmNote(base({ reasons: ['hedged', 'low_confidence'] })));
    expect(text).toContain('because the wording is hedged');
    expect(text).toContain('Confirm promise');
  });
});

describe('coach: broken at birth (9)', () => {
  it('warns the maker with the plan reason and two actions', () => {
    const d = coachNote(base({ state: 'broken', stateReason: { code: 'plan_later_than_promise', text: 'The epic PLAT-33510 due date is now 2027-05-21, after the promised 2027-03-31.' } }), LINKS);
    const text = adfPlain(d);
    expect(text).toContain('Heads-up: this promise already conflicts with the plan');
    expect(text).toContain('The plan says otherwise: The epic PLAT-33510 due date is now 2027-05-21');
    expect(json(d)).toContain('"panelType":"warning"');
    expect(json(d)).toContain('"id":"agent-1"');
  });
});

describe('broken / at risk / recovered notes (2)', () => {
  const broken = base({
    state: 'broken',
    stateReason: { code: 'plan_later_than_promise', text: 'The epic PLAT-33510 due date is now 2027-05-21, after the promised 2027-03-31.' },
    evidence: [{ type: 'due_date_changed', ref: 'PLAT-33510', before: '2027-03-31', after: '2027-05-21', at: '2026-11-26T14:24:00Z', actor: 'pm-1' }],
  });
  it('broken: what we said, what changed, who changed it, numbered actions', () => {
    const d = changeNote(broken, LINKS, { actor: 'pm-1' });
    const text = adfPlain(d);
    expect(text).toContain('Promise broken • by Nexura');
    expect(text).toContain('On 26 November 2026 we told Northwind Logistics: “The new bulk export engine ships in Q1”. Promised: 31 March 2027, from “in Q1”.');
    expect(text).toContain('What changed: The epic PLAT-33510 due date is now 2027-05-21');
    expect(text).toContain('Changed by @pm-1 on 26 November 2026.');
    expect(text).toContain('Recommended actions:');
    expect(json(d)).toContain('"type":"orderedList"');
    expect(json(d)).toContain('"panelType":"error"');
  });
  it('does not mention app or system actors', () => {
    expect(adfPlain(changeNote(broken, LINKS, { actor: 'nexura' }))).not.toContain('Changed by');
  });
  it('at risk and recovered use their own panels', () => {
    expect(json(changeNote(base({ state: 'at_risk' })))).toContain('"panelType":"warning"');
    const rec = changeNote(base({ state: 'open' }));
    expect(adfPlain(rec)).toContain('Back on track');
    expect(json(rec)).toContain('"panelType":"success"');
  });
});

describe('PM impact comment (4)', () => {
  it('lists every broken promise with customer, quote, promised date and ticket', () => {
    const a = base({ state: 'broken' });
    const b = base({ id: 'c2-0', customer: { orgName: 'Acme Health' }, quote: 'scheduled S3 exports are planned for Q1 2027', sourceIssueKey: 'ENGS-31', state: 'broken' });
    const c = base({ id: 'c3-0', customer: { orgName: 'Brightline Retail' }, quote: "we'll have it in your hands by the end of March", sourceIssueKey: 'ENGS-32', state: 'broken' });
    const d = pmImpactNote('PLAT-33510', [a, b, c], LINKS, { actor: 'pm-1', cause: ['due date 2027-03-12 → 2027-05-21'] });
    const text = adfPlain(d);
    expect(text).toContain('This change broke 3 customer promises to 3 customers • by Nexura');
    expect(text).toContain('@pm-1 The latest change to PLAT-33510 (due date 2027-03-12 → 2027-05-21) moved the plan past what these customers were told:');
    expect(text).toContain('Acme Health — “scheduled S3 exports are planned for Q1 2027”');
    expect(json(d)).toContain('https://acme.atlassian.net/browse/ENGS-32');
  });
});

describe('follow-up and review notes (3, 8)', () => {
  it('tracking note confirms the new dependency and status', async () => {
    const { trackingNote } = await import('../src/notes.js');
    const text = adfPlain(trackingNote(base(), LINKS));
    expect(text).toContain('Now tracking • by Nexura');
    expect(text).toContain('now depends on PLAT-33513 → epic PLAT-33510.');
    expect(text).toContain('Status: On track.');
  });
  it('review lists ticket promises, other customer promises and reply guidance', async () => {
    const { reviewNote } = await import('../src/notes.js');
    const broken = base({ state: 'broken', stateReason: { code: 'x', text: 'The epic moved.' } });
    const other = base({ id: 'o', sourceIssueKey: 'ENGS-39', quote: 'answer within 2 business days', state: 'open' });
    const d = reviewNote('ENGS-30', [broken], [other], LINKS, 'agent-9');
    const text = adfPlain(d);
    expect(text).toContain('Promise review of ENGS-30 • by Nexura');
    expect(text).toContain('@agent-9 1 promise recorded on this ticket to Northwind Logistics:');
    expect(text).toContain('Broken — “The new bulk export engine ships in Q1”');
    expect(text).toContain('Other open promises to Northwind Logistics:');
    expect(text).toContain('1 earlier promise no longer holds (ENGS-30)');
    expect(text).not.toContain('at risk (');
    expect(JSON.stringify(d)).toContain('"panelType":"warning"');
  });
  it('review separates at-risk from broken, names tickets, and does not double count', async () => {
    const { reviewNote } = await import('../src/notes.js');
    const onTicket = base({ state: 'open' });
    const risky = base({ id: 'r', sourceIssueKey: 'ORBS-10', quote: 'answer within 2 business days', state: 'at_risk', stateReason: { code: 'deadline_near', text: '2 days left.' } });
    const text = adfPlain(reviewNote('ORBS-4', [onTicket], [onTicket, risky]));
    expect(text).toContain('1 promise is at risk (ORBS-10)');
    expect(text).not.toContain('no longer hold');
  });
  it('review of a ticket with no promises says so', async () => {
    const { reviewNote } = await import('../src/notes.js');
    expect(adfPlain(reviewNote('ENGS-1', [], []))).toContain('No promises are recorded on this ticket yet.');
  });
});

describe('promise brief (inbound customer question)', () => {
  it('broken match: quotes the promise, who made it, why it broke, and the honest next steps', async () => {
    const { briefNote } = await import('../src/notes.js');
    const broken = base({ state: 'broken', stateReason: { code: 'x', text: 'The epic ORB-1 due date is now 2027-05-21, after the promised 2027-03-31.' }, sourceIssueKey: 'ORBS-1' });
    const d = briefNote('Northwind Logistics', [{ promise: broken, matchedOn: ['engine', 'export'] }], [], LINKS);
    const text = adfPlain(d);
    expect(text).toContain('Promise brief • by Nexura');
    expect(text).toContain('Northwind Logistics is asking about a commitment. Nexura found the promise:');
    expect(text).toContain('Broken — “The new bulk export engine ships in Q1”');
    expect(text).toContain('The epic ORB-1 due date is now 2027-05-21');
    expect(text).toContain('(matched on: engine, export)');
    expect(text).toContain('Do not repeat the old date');
    expect(JSON.stringify(d)).toContain('"panelType":"error"');
  });
  it('no match: says so and lists open promises, never guesses', async () => {
    const { briefNote } = await import('../src/notes.js');
    const text = adfPlain(briefNote('Acme Health', [], [base({ customer: { orgName: 'Acme Health' } })]));
    expect(text).toContain('no recorded promise matches this message');
    expect(text).toContain('Open promises to Acme Health:');
  });
  it('unknown customer: asks to add the reporter to an organization', async () => {
    const { briefNote } = await import('../src/notes.js');
    expect(adfPlain(briefNote(null, [], []))).toContain('add the reporter to their organization');
  });
});
