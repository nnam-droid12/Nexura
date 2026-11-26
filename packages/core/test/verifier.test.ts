import { describe, expect, it } from 'vitest';
import { locateQuote, verifyCandidate, type VerifyInput } from '../src/verifier.js';
import type { VersionInfo } from '../src/types.js';

const VERSIONS: VersionInfo[] = [
  { id: '32', name: '3.2', projectKey: 'PROD', releaseDate: '2026-12-15', released: false },
  { id: '33', name: '3.3', projectKey: 'PROD', releaseDate: '2027-01-20', released: false },
];
const TEXT = "Hi Dana, thanks for your patience. The export bug is fixed in the 3.2 release, and we’ll have the SSO workaround to you by Friday. We'll also look into the dashboard slowness.";

const input = (over: Omit<Partial<VerifyInput>, 'candidate'> & { candidate?: Partial<VerifyInput['candidate']> } = {}): VerifyInput => ({
  text: TEXT,
  author: { accountId: 'agent-1', isInternal: true },
  reporterAccountId: 'cust-1',
  madeAt: '2026-11-25T10:00:00Z', // Wednesday
  timeZone: 'UTC',
  issue: { key: 'SUP-7', projectKey: 'PROD', parentKey: null, linkedKeys: [] },
  versions: VERSIONS,
  ...over,
  candidate: { quote: 'The export bug is fixed in the 3.2 release', confidence: 0.9, ...over.candidate },
});

describe('quote must be verbatim', () => {
  it('accepts an exact quote and returns offsets into the source text', () => {
    const r = verifyCandidate(input());
    expect(r.verdict).toBe('accept');
    expect(TEXT.slice(r.quoteOffsets!.start, r.quoteOffsets!.end)).toBe('The export bug is fixed in the 3.2 release');
  });
  it('tolerates whitespace and typographic quote differences only', () => {
    const r = verifyCandidate(input({ candidate: { quote: "we'll  have the SSO workaround\nto you by Friday" } }));
    expect(r.verdict).toBe('accept');
    expect(r.quote).toBe('we’ll have the SSO workaround to you by Friday');
  });
  it.each([
    'The export bug will be fixed in the 3.2 release', // paraphrase
    'The export bug is fixed in the 3.3 release', // changed fact
    'the export bug is fixed in the 3.2 release', // case changed
  ])('rejects a non-verbatim quote: %s', (quote) => {
    const r = verifyCandidate(input({ candidate: { quote } }));
    expect(r.verdict).toBe('reject');
    expect(r.reasons).toContain('quote_not_verbatim');
  });
  it('rejects empty quotes', () => {
    expect(verifyCandidate(input({ candidate: { quote: '  ' } })).reasons).toContain('quote_empty');
  });
  it('locateQuote strips surrounding quote marks the model may add', () => {
    expect(locateQuote('We ship in Q1.', '"We ship in Q1"')).toEqual({ start: 0, end: 13 });
  });
});

describe('author must be internal', () => {
  it('rejects customer-authored text', () => {
    expect(verifyCandidate(input({ author: { accountId: 'cust-2', isInternal: false } })).reasons).toEqual(['author_not_internal']);
  });
  it('rejects the reporter even if licensed', () => {
    expect(verifyCandidate(input({ author: { accountId: 'cust-1', isInternal: true } })).reasons).toEqual(['author_is_reporter']);
  });
});

describe('deadline is decided by code, not the model', () => {
  it('version promise resolves to the version release date and sets the version target', () => {
    const r = verifyCandidate(input());
    expect(r.promiseKind).toBe('version');
    expect(r.promisedBy).toMatchObject({ date: '2026-12-15', versionId: '32', versionName: '3.2' });
    expect(r.target?.versionId).toBe('32');
  });
  it('"by Friday" relative to madeAt in the site timezone', () => {
    const r = verifyCandidate(input({ candidate: { quote: 'we’ll have the SSO workaround to you by Friday', promisedByRaw: 'by Friday' } }));
    expect(r.promisedBy?.date).toBe('2026-11-27');
    expect(r.promisedBy?.raw).toBe('by Friday');
  });
  it('ignores a promisedByRaw that is not inside the quote (model hallucination)', () => {
    const r = verifyCandidate(input({ candidate: { quote: 'we’ll have the SSO workaround to you by Friday', promisedByRaw: 'by Monday' } }));
    expect(r.promisedBy?.date).toBe('2026-11-27');
  });
  it('ignores a promisedByRaw that is not a time expression (e.g. "we")', () => {
    const r = verifyCandidate(input({ candidate: { quote: 'we’ll have the SSO workaround to you by Friday', promisedByRaw: 'we' } }));
    expect(r.verdict).toBe('accept');
    expect(r.promisedBy).toMatchObject({ date: '2026-11-27', raw: 'by Friday' });
  });
  it('ignores the model-proposed kind', () => {
    const r = verifyCandidate(input({ candidate: { kind: 'quarter' } }));
    expect(r.promiseKind).toBe('version');
  });
  it('no time or version at all → rejected (not trackable)', () => {
    const r = verifyCandidate(input({ candidate: { quote: "We'll also look into the dashboard slowness" } }));
    expect(r.verdict).toBe('reject');
    expect(r.reasons).toContain('date_no_expression');
  });
  it('vague deadline → needs confirmation, never a guess', () => {
    const r = verifyCandidate(input({ text: 'We will ship the fix soon.', candidate: { quote: 'We will ship the fix soon' } }));
    expect(r.verdict).toBe('confirm');
    expect(r.reasons).toContain('date_vague');
    expect(r.promisedBy?.date).toBeUndefined();
  });
  it('unknown version → needs confirmation', () => {
    const r = verifyCandidate(input({ text: 'This is fixed in the 9.1 release.', candidate: { quote: 'This is fixed in the 9.1 release' } }));
    expect(r.verdict).toBe('confirm');
    expect(r.reasons).toContain('date_unknown_version');
  });
});

describe('abstain rules', () => {
  it('low confidence → confirm; very low → reject', () => {
    expect(verifyCandidate(input({ candidate: { confidence: 0.4 } })).verdict).toBe('confirm');
    expect(verifyCandidate(input({ candidate: { confidence: 0.1 } })).verdict).toBe('reject');
  });
  it('hedged and negated promises need a human', () => {
    const hedged = verifyCandidate(input({ text: 'Hopefully we ship it in Q1.', candidate: { quote: 'Hopefully we ship it in Q1' } }));
    expect(hedged.verdict).toBe('confirm');
    expect(hedged.reasons).toContain('hedged');
    const neg = verifyCandidate(input({ text: "We won't have this by Friday.", candidate: { quote: "We won't have this by Friday" } }));
    expect(neg.reasons).toContain('negated');
  });
  it('conditional promises are tracked as conditional but accepted', () => {
    const r = verifyCandidate(input({ text: 'If QA signs off, it will go out in the 3.3 release.', candidate: { quote: 'If QA signs off, it will go out in the 3.3 release' } }));
    expect(r.verdict).toBe('accept');
    expect(r.promiseKind).toBe('conditional');
    expect(r.promisedBy?.date).toBe('2027-01-20');
  });
  it('questions are rejected', () => {
    const r = verifyCandidate(input({ text: 'Will it be in 3.2?', candidate: { quote: 'Will it be in 3.2?' } }));
    expect(r.reasons).toContain('question');
  });
});

describe('target resolution priority', () => {
  const linked = { key: 'SUP-7', projectKey: 'PROD', parentKey: null, linkedKeys: ['PROD-12'], linkedParents: { 'PROD-12': 'PROD-1' } };
  it('explicit, existing issue key wins', () => {
    const r = verifyCandidate(input({
      text: 'PROD-40 will be fixed in the 3.2 release.',
      candidate: { quote: 'PROD-40 will be fixed in the 3.2 release' },
      issue: linked,
      knownIssueKeys: new Set(['PROD-40']),
    }));
    expect(r.targetResolution).toBe('explicit_link');
    expect(r.target?.workItemKey).toBe('PROD-40');
  });
  it('a mentioned key that does not exist is ignored', () => {
    const r = verifyCandidate(input({
      text: 'FAKE-99 will be fixed in the 3.2 release.',
      candidate: { quote: 'FAKE-99 will be fixed in the 3.2 release' },
      issue: linked,
      knownIssueKeys: new Set(),
    }));
    expect(r.targetResolution).toBe('graph_path');
  });
  it('single linked work item (support → dev) with its epic', () => {
    const r = verifyCandidate(input({ issue: linked }));
    expect(r.targetResolution).toBe('graph_path');
    expect(r.target).toMatchObject({ workItemKey: 'PROD-12', epicKey: 'PROD-1', versionId: '32' });
  });
  it('falls back to the same issue and its parent', () => {
    const r = verifyCandidate(input({ issue: { key: 'PROD-12', projectKey: 'PROD', parentKey: 'PROD-1', linkedKeys: [] } }));
    expect(r.targetResolution).toBe('same_issue');
    expect(r.target).toMatchObject({ workItemKey: 'PROD-12', epicKey: 'PROD-1' });
  });
  it('several links and no version → unresolved → needs confirmation', () => {
    const r = verifyCandidate(input({
      text: 'We will ship this by Friday.',
      candidate: { quote: 'We will ship this by Friday' },
      issue: { key: 'SUP-7', projectKey: 'PROD', linkedKeys: ['PROD-12', 'PROD-13'] },
    }));
    expect(r.targetResolution).toBe('unresolved');
    expect(r.verdict).toBe('confirm');
  });
});
