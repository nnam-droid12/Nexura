import { describe, expect, it } from 'vitest';
import {
  FallbackExtractor,
  ReplayExtractor,
  RulesExtractor,
  buildMessages,
  parseExtraction,
  textHash,
  toolArgsFromChatResponse,
  type ExtractorPort,
} from '../src/extractor.js';
import { processComment, type CommentInput } from '../src/pipeline.js';

const TEXT = "Hi Dana, thanks for your patience. The export bug is fixed in the 3.2 release, and we'll have the SSO workaround to you by Friday. We'll also look into the dashboard slowness.";
const comment = (over: Partial<CommentInput> = {}): CommentInput => ({
  body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: TEXT }] }] },
  author: { accountId: 'agent-1', isInternal: true },
  reporterAccountId: 'cust-1',
  isPublic: true,
  madeAt: '2026-11-25T10:00:00Z',
  timeZone: 'UTC',
  issue: { key: 'SUP-7', projectKey: 'PROD', linkedKeys: ['PROD-12'], linkedParents: { 'PROD-12': 'PROD-1' } },
  versions: [{ id: '32', name: '3.2', projectKey: 'PROD', releaseDate: '2026-12-15', released: false }],
  ...over,
});

/** The exact tool arguments the probe recorded from claude-haiku-5-5 on 2026-11-26 (SPIKES.md §3). */
const RECORDED_HAIKU = {
  promises: [
    { quote: "we'll have the SSO workaround to you by Friday", promisedByRaw: 'we', kind: 'date', isConditional: false, confidence: 0.95, targetMention: 'SSO workaround' },
    { quote: 'The export bug is fixed in the 3.2 release', promisedByRaw: 'we', kind: 'version', isConditional: false, confidence: 0.5, targetMention: 'export bug fix in 3.2 release' },
    { quote: "We'll also look into the dashboard slowness.", promisedByRaw: 'we', kind: 'relative', isConditional: false, confidence: 0.6, targetMention: 'dashboard slowness' },
  ],
};

const fixed = (args: unknown): ExtractorPort => ({
  extract: async () => ({ mode: 'llm', model: 'test', promptVersion: 'v', candidates: parseExtraction(args) }),
});

describe('pipeline with the recorded Haiku output', () => {
  it('code overrules the model: hallucinated non-promise dropped, deadlines parsed by code', async () => {
    const out = await processComment(comment(), fixed(RECORDED_HAIKU));
    expect(out.prefilter.candidates).toHaveLength(1); // one sentence holds both promises
    const quotes = out.promises.map((p) => p.quote);
    expect(quotes).toEqual(["we'll have the SSO workaround to you by Friday", 'The export bug is fixed in the 3.2 release']);
    const [sso, exp] = out.promises;
    expect(sso!.promisedBy?.date).toBe('2026-11-27'); // "we" ignored; code found "by Friday"
    expect(sso!.initialState).toBe('open');
    expect(exp!.promisedBy).toMatchObject({ date: '2026-12-15', versionId: '32' });
    expect(exp!.initialState).toBe('open'); // confidence 0.5 is at the confirm threshold
    expect(exp!.target).toMatchObject({ workItemKey: 'PROD-12', epicKey: 'PROD-1', versionId: '32' });
    // "We'll also look into the dashboard slowness" has no deadline → only ever a question, never a promise.
    expect(out.promises.find((p) => p.quote?.includes('dashboard'))).toBeUndefined();
  });

  it('the model never sees comments the pre-filter rejects', async () => {
    let calls = 0;
    const spy: ExtractorPort = { extract: async () => { calls++; return { mode: 'llm', model: 'x', promptVersion: 'v', candidates: [] }; } };
    await processComment(comment({ body: 'Thanks, we will look into it.' }), spy);
    await processComment(comment({ author: { accountId: 'cust-1', isInternal: false } }), spy);
    await processComment(comment({ isPublic: false }), spy);
    expect(calls).toBe(0);
  });

  it('a fabricated quote is rejected with a reason', async () => {
    const out = await processComment(comment(), fixed({ promises: [{ quote: 'The export bug will ship in Q1', confidence: 0.99, isConditional: false }] }));
    expect(out.promises).toHaveLength(0);
    expect(out.rejected[0]?.reasons).toContain('quote_not_verbatim');
  });

  it('duplicate and overlapping quotes collapse to one promise', async () => {
    const out = await processComment(comment(), fixed({ promises: [
      { quote: "we'll have the SSO workaround to you by Friday", confidence: 0.9, isConditional: false },
      { quote: 'SSO workaround to you by Friday', confidence: 0.9, isConditional: false },
    ] }));
    expect(out.promises).toHaveLength(1);
  });
});

describe('extractors', () => {
  it('rules extractor (no AI) records a clear promise directly', async () => {
    const out = await processComment(comment({ body: 'The export bug will be fixed in the 3.2 release.' }), new RulesExtractor());
    expect(out.extraction?.mode).toBe('rules');
    expect(out.promises).toHaveLength(1);
    expect(out.promises[0]!.initialState).toBe('open');
    expect(out.promises[0]!.promisedBy?.date).toBe('2026-12-15');
  });
  it('rules extractor leaves hedged promises for a person to confirm', async () => {
    const out = await processComment(comment({ body: 'Hopefully we can ship the export fix in the 3.2 release.' }), new RulesExtractor());
    expect(out.promises[0]!.initialState).toBe('needs_confirmation');
  });

  it('replay extractor replays recorded output by text hash and labels it', async () => {
    const replay = new ReplayExtractor([{ hash: textHash(TEXT), model: 'claude-haiku-5-5', promptVersion: 'extract-v1', args: RECORDED_HAIKU }]);
    const out = await processComment(comment(), replay);
    expect(out.extraction?.model).toBe('REPLAY:claude-haiku-5-5');
    expect(out.promises).toHaveLength(2);
  });

  it('replay miss degrades to rules and says so', async () => {
    const out = await processComment(comment({ body: 'We will ship it by Friday.' }), new ReplayExtractor([]));
    expect(out.extraction).toMatchObject({ mode: 'rules', degradedFrom: 'replay' });
  });

  it('LLM failure (e.g. admin disabled AI models) degrades to rules, never silence', async () => {
    const broken: ExtractorPort = { extract: async () => { throw new Error('LLM access disabled'); } };
    const out = await processComment(comment(), new FallbackExtractor(broken));
    expect(out.extraction).toMatchObject({ mode: 'rules', degradedFrom: 'llm', error: 'LLM access disabled' });
    // The deterministic rules still find both promises in the sentence, and not the "look into it" non-promise.
    expect(out.promises.map((p) => p.promisedBy?.date).sort()).toEqual(['2026-11-27', '2026-12-15']);
  });
});

describe('parsing model output defensively', () => {
  it('accepts JSON strings and objects; drops malformed entries', () => {
    expect(parseExtraction(JSON.stringify(RECORDED_HAIKU))).toHaveLength(3);
    expect(parseExtraction({ promises: [{ quote: '' }, { nope: 1 }, null, { quote: 'ok', confidence: 7, kind: 'bogus' }] })).toEqual([{ quote: 'ok', confidence: 1 }]);
    expect(parseExtraction('{not json')).toEqual([]);
    expect(parseExtraction({})).toEqual([]);
  });
  it('reads tool-call arguments from a chat response', () => {
    const res = { choices: [{ finish_reason: 'tool_use', message: { tool_calls: [{ function: { name: 'record_promises', arguments: '{"promises":[]}' } }] } }] };
    expect(toolArgsFromChatResponse(res)).toBe('{"promises":[]}');
    expect(toolArgsFromChatResponse({})).toBeNull();
  });
  it('prompt points the model at pre-filtered sentences', () => {
    const msgs = buildMessages({ text: 'A. B will ship by Friday.', candidates: [{ text: 'B will ship by Friday.', start: 3, end: 25, commitment: ['will ship'], temporal: [], negated: false, hedged: false }] });
    expect(msgs[1]!.content).toContain('1. "B will ship by Friday."');
  });
  it('text hash is stable', () => {
    expect(textHash('abc')).toBe(textHash('abc'));
    expect(textHash('abc')).not.toBe(textHash('abd'));
  });
});
