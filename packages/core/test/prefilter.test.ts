import { describe, expect, it } from 'vitest';
import { prefilter, splitSentences, type PrefilterInput } from '../src/prefilter.js';

const AGENT = { accountId: 'agent-1', isInternal: true };
const CUSTOMER = { accountId: 'cust-1', isInternal: false };
const base = (text: string, extra: Partial<PrefilterInput> = {}): PrefilterInput => ({
  text,
  author: AGENT,
  reporterAccountId: 'cust-1',
  isPublic: true,
  ...extra,
});
const run = (text: string, extra: Partial<PrefilterInput> = {}) => prefilter(base(text, extra));

describe('real promises pass', () => {
  it.each([
    'This will be fixed in the 3.2 release.',
    'That feature ships in Q1.',
    "We'll have a workaround to you by Friday.",
    'The fix is planned for version 3.3.',
    'ETA is next week.',
    'You should have it by end of month.',
    "I'll send the updated report tomorrow.",
    'We expect this to be resolved by December 12.',
    "It's scheduled for the next release.",
    'The export issue is fixed in 3.2, rolling out on Monday.',
    'We are targeting Q2 2027 for SSO.',
    'If QA signs off, it will go out in v3.3.',
    'We’ll get you an answer within 2 business days.',
    'Hopefully we can offer EU data residency in H1.', // regression: seed R-11
  ])('%s', (text) => {
    const r = run(text);
    expect(r.reason).toBe('candidate');
    expect(r.pass).toBe(true);
  });
});

describe('tricky non-promises exit at zero cost', () => {
  it.each([
    ["We'll look into it.", 'no_time_or_version'],
    ['Thanks for the logs, I have passed them to engineering.', 'no_commitment_language'],
    ['Can you confirm whether this happens on Friday too?', 'no_commitment_language'],
    ['Released in 3.1 last month, as noted.', 'no_commitment_language'],
    ['We will investigate. The bug was reported on Friday.', 'no_sentence_with_both'],
  ] as const)('%s → %s', (text, reason) => {
    const r = run(text);
    expect(r.pass).toBe(false);
    expect(r.reason).toBe(reason);
  });

  it('a customer writing "I hope this is fixed by Q1" is never a promise by us', () => {
    expect(run('I hope this is fixed by Q1, we will churn otherwise.', { author: CUSTOMER }).reason).toBe('not_internal_author');
  });
  it('an internal author who is also the reporter is not promising a customer', () => {
    expect(run('This will ship in Q1.', { author: { accountId: 'cust-1', isInternal: true } }).reason).toBe('author_is_reporter');
  });
  it('JSM internal notes are a separate case', () => {
    expect(run('Engineering says this will ship in Q1.', { isPublic: false }).reason).toBe('internal_note');
  });
  it('plain Jira comments (isPublic null) are treated as public', () => {
    expect(run('This will ship in Q1.', { isPublic: null }).pass).toBe(true);
  });
  it('empty', () => expect(run('   ').reason).toBe('empty'));
  it('questions are skipped even with both signals', () => {
    expect(run('Will this be fixed by Friday?').pass).toBe(false);
  });
});

describe('candidate details', () => {
  it('returns only the qualifying sentence with offsets into the original text', () => {
    const text = "Hi Dana, thanks for waiting. We'll look into the slowness. The export fix will be in the 3.2 release.";
    const r = run(text);
    expect(r.candidates).toHaveLength(1);
    const c = r.candidates[0]!;
    expect(text.slice(c.start, c.end)).toBe('The export fix will be in the 3.2 release.');
    expect(c.temporal.map((t) => text.slice(t.start, t.end))).toEqual(['in the 3.2 release']);
  });
  it('flags negation and hedging instead of dropping', () => {
    const neg = run("We won't have this by Friday, sorry.").candidates[0]!;
    expect(neg.negated).toBe(true);
    const hedge = run('Hopefully we will ship it in Q1.').candidates[0]!;
    expect(hedge.hedged).toBe(true);
  });
  it('multiple promises in one comment', () => {
    const r = run("The export bug is fixed in the 3.2 release. We'll have the SSO workaround to you by Friday.");
    expect(r.candidates).toHaveLength(2);
  });
});

describe('sentence splitting', () => {
  it('does not split version numbers or decimals', () => {
    expect(splitSentences('Fixed in 3.2.1 today. Next one.').map((s) => s.text)).toEqual(['Fixed in 3.2.1 today.', 'Next one.']);
  });
  it('splits on newlines', () => {
    expect(splitSentences('line one\nline two').map((s) => s.text)).toEqual(['line one', 'line two']);
  });
});
