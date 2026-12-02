import { describe, expect, it } from 'vitest';
import { RulesExtractor, rulesConfidence, splitPromiseClauses } from '../src/extractor.js';
import { processComment, type CommentInput } from '../src/pipeline.js';

const run = (body: string, over: Partial<CommentInput> = {}) =>
  processComment({
    body,
    author: { accountId: 'agent', isInternal: true },
    reporterAccountId: 'customer',
    isPublic: true,
    madeAt: '2026-11-25T10:00:00Z',
    timeZone: 'UTC',
    issue: { key: 'ORBS-1', projectKey: 'ORBS', linkedKeys: ['ORB-4'], linkedParents: { 'ORB-4': 'ORB-1' } },
    versions: [{ id: '32', name: '3.2', projectKey: 'ORB', releaseDate: '2026-12-15', released: false }, { id: '33', name: '3.3', projectKey: 'ORB', releaseDate: '2027-01-26', released: false }],
    ...over,
  }, new RulesExtractor());

describe('clause splitting', () => {
  it('splits two independent promises in one sentence', () => {
    expect(splitPromiseClauses("The export bug is fixed in the 3.2 release, and we'll have the SSO workaround to you by Friday.")).toEqual([
      'The export bug is fixed in the 3.2 release', "we'll have the SSO workaround to you by Friday.",
    ]);
  });
  it('keeps a sentence whole when a part is not a promise on its own', () => {
    expect(splitPromiseClauses("Thanks for the logs and we'll ship the fix in 3.2.")).toEqual(["Thanks for the logs and we'll ship the fix in 3.2."]);
  });
});

describe('confidence', () => {
  it.each([
    ['The new export engine ships in Q1', true, 0.85],
    ['Push notifications should land in Q2', true, 0.6],
    ['Hopefully we can offer EU data residency in H1', true, 0.35],
    ["We won't have it by Friday", true, 0.35],
    ['We will fix it soon', false, 0.4],
  ] as const)('%s → %s', (clause, specific, want) => expect(rulesConfidence(clause, specific)).toBe(want));
});

describe('no-AI extraction on realistic replies', () => {
  it.each([
    ["Thanks Dana, I've confirmed this with the product team. The new bulk export engine ships in Q1, and it removes the 50k row limit entirely.", '2027-03-31'],
    ['Good news, Priya: scheduled S3 exports are part of the export overhaul, which is planned for Q1 2027.', '2027-03-31'],
    ["Marco, column mapping is coming with the new export experience, and we'll have it in your hands by the end of March.", '2027-03-31'],
    ['This is fixed in the 3.2 release, which is scheduled for mid-December.', '2026-12-15'],
    ['We expect the retry fix to be live by December 18.', '2026-12-18'],
    ['Push notifications should land in Q2.', '2027-06-30'],
  ])('records "%s" as an open promise due %s', async (body, date) => {
    const out = await run(body);
    expect(out.promises).toHaveLength(1);
    expect(out.promises[0]!.initialState).toBe('open');
    expect(out.promises[0]!.promisedBy?.date).toBe(date);
  });
  it('two promises in one reply', async () => {
    const out = await run("The SCIM fix will be in 3.3. If you need a stopgap, we'll send you a manual deprovisioning script by Friday.");
    expect(out.promises.map((p) => p.promisedBy?.date).sort()).toEqual(['2026-11-27', '2027-01-26']);
    expect(out.promises.every((p) => p.initialState === 'open')).toBe(true);
  });
  it.each([
    "Thanks for the details. We'll look into the dashboard performance and get back to you.",
    'That fix was not in 3.1, which released in October.',
    'Can you tell us whether it happens on Fridays too?',
  ])('never invents a promise: %s', async (body) => {
    expect((await run(body)).promises).toEqual([]);
  });
  it('hedged and vague wording becomes a possible promise, not a fact', async () => {
    expect((await run('Hopefully we can offer EU data residency in H1.')).promises[0]!.initialState).toBe('needs_confirmation');
    expect((await run('We will ship the fix soon.')).promises[0]!.initialState).toBe('needs_confirmation');
  });
});
