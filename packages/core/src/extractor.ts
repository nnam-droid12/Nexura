/**
 * Extraction: "AI proposes". Three interchangeable extractors behind one port:
 *  - LLM   (Forge LLM, adapter lives in the app; this file builds the prompt and parses the reply)
 *  - REPLAY (recorded fixtures, so CI and judges can run everything without model calls)
 *  - RULES (no AI at all: pre-filter sentences become low-confidence "possible promises")
 * Whatever the source, every candidate then goes through the verifier.
 */
import type { CandidateSentence } from './prefilter.js';
import type { ExtractedCandidate } from './verifier.js';
import type { PromiseKind } from './types.js';

export const PROMPT_VERSION = 'extract-v1';

export type ExtractorMode = 'llm' | 'replay' | 'rules';

export interface ExtractionRequest {
  /** Plain text of the whole comment. */
  text: string;
  /** Sentences the pre-filter flagged. The model sees the whole text but is told where to look. */
  candidates: CandidateSentence[];
}

export interface ExtractionResult {
  mode: ExtractorMode;
  model: string;
  promptVersion: string;
  candidates: ExtractedCandidate[];
  usage?: { input_tokens?: number; output_tokens?: number };
  /** Set when the extractor degraded (e.g. LLM disabled by admin → rules). */
  degradedFrom?: ExtractorMode;
  error?: string;
}

export interface ExtractorPort {
  extract(req: ExtractionRequest): Promise<ExtractionResult>;
}

// ---------------- prompt ----------------

export const SYSTEM_PROMPT = `You find commitments that a company's support or account staff made to a customer.

Rules:
- Only report commitments the AUTHOR (or their company: "we", "the team") makes to the customer about delivery, a fix, a feature, a response, or a date.
- Evidence first: "quote" must be copied EXACTLY, character for character, from the comment. Do not paraphrase, fix typos, or join separate sentences.
- "promisedByRaw" is the exact time or version phrase inside the quote (e.g. "by Friday", "in the 3.2 release", "in Q1"). Never a pronoun.
- Not commitments: intentions without a time or version ("we'll look into it"), questions, things already done, statements about the past, the customer's own hopes, and refusals.
- If the commitment depends on a condition ("if QA signs off", "once the vendor ships"), set isConditional true.
- Abstain rather than guess. If you are not sure, return an empty list.
- confidence: 0.9+ explicit commitment with a clear time/version; 0.5–0.8 softer wording ("should", "expect"); below 0.5 unsure.`;

export const EXTRACT_TOOL = {
  type: 'function' as const,
  function: {
    name: 'record_promises',
    description: 'Record every commitment found in the comment. Return an empty list if there are none.',
    parameters: {
      type: 'object',
      properties: {
        promises: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              quote: { type: 'string', description: 'Exact verbatim span from the comment containing the commitment.' },
              promisedByRaw: { type: 'string', description: 'Exact time or version phrase inside the quote.' },
              kind: { type: 'string', enum: ['date', 'version', 'quarter', 'relative', 'conditional'] },
              targetMention: { type: 'string', description: 'What is promised (feature, fix, issue key), in a few words.' },
              isConditional: { type: 'boolean' },
              confidence: { type: 'number', minimum: 0, maximum: 1 },
            },
            required: ['quote', 'promisedByRaw', 'isConditional', 'confidence'],
          },
        },
      },
      required: ['promises'],
    },
  },
};

export function buildMessages(req: ExtractionRequest): { role: 'system' | 'user'; content: string }[] {
  const hints = req.candidates.map((c, i) => `${i + 1}. "${c.text}"`).join('\n');
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Comment:\n"""\n${req.text}\n"""\n\nSentences that may contain commitments (look here first, but quote exactly from the comment):\n${hints}`,
    },
  ];
}

// ---------------- parsing (pure, defensive) ----------------

const KINDS: PromiseKind[] = ['date', 'version', 'quarter', 'relative', 'conditional'];

/** Parse the tool-call arguments returned by the model. Malformed entries are dropped, never repaired. */
export function parseExtraction(args: unknown): ExtractedCandidate[] {
  let obj: unknown = args;
  if (typeof args === 'string') {
    try { obj = JSON.parse(args); } catch { return []; }
  }
  const list = (obj as { promises?: unknown })?.promises;
  if (!Array.isArray(list)) return [];
  const out: ExtractedCandidate[] = [];
  for (const raw of list.slice(0, 20)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.quote !== 'string' || !r.quote.trim()) continue;
    const conf = typeof r.confidence === 'number' && Number.isFinite(r.confidence) ? r.confidence : 0;
    const c: ExtractedCandidate = { quote: r.quote, confidence: Math.max(0, Math.min(1, conf)) };
    if (typeof r.promisedByRaw === 'string' && r.promisedByRaw.trim()) c.promisedByRaw = r.promisedByRaw;
    if (typeof r.kind === 'string' && (KINDS as string[]).includes(r.kind)) c.kind = r.kind as PromiseKind;
    if (typeof r.targetMention === 'string' && r.targetMention.trim()) c.targetMention = r.targetMention;
    if (typeof r.isConditional === 'boolean') c.isConditional = r.isConditional;
    out.push(c);
  }
  return out;
}

/** Extract the tool-call arguments from a Forge LLM `chat()` response. */
export function toolArgsFromChatResponse(res: unknown): unknown {
  const choice = (res as { choices?: { message?: { tool_calls?: { function?: { name?: string; arguments?: unknown } }[] } }[] })?.choices?.[0];
  const call = choice?.message?.tool_calls?.find((t) => t.function?.name === EXTRACT_TOOL.function.name) ?? choice?.message?.tool_calls?.[0];
  return call?.function?.arguments ?? null;
}

// ---------------- rules & replay extractors ----------------

/** No-AI extractor. Every pre-filter sentence becomes a low-confidence candidate → "Possible promise, confirm?". */
export class RulesExtractor implements ExtractorPort {
  constructor(private readonly confidence = 0.45) {}
  async extract(req: ExtractionRequest): Promise<ExtractionResult> {
    return {
      mode: 'rules',
      model: 'rules',
      promptVersion: 'rules-v1',
      candidates: req.candidates.map((c) => ({
        quote: c.text.replace(/[.!]+$/, ''),
        ...(c.temporal[0] ? { promisedByRaw: c.temporal[0].raw } : {}),
        confidence: this.confidence,
      })),
    };
  }
}

/** FNV-1a 32-bit, hex. Stable cache/fixture key for a comment text. */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export interface ReplayFixture {
  hash: string;
  model: string;
  promptVersion: string;
  /** Raw tool arguments as recorded from the model. */
  args: unknown;
}

/** Replays recorded model outputs. Unknown texts fall back to rules and say so. */
export class ReplayExtractor implements ExtractorPort {
  private readonly byHash: Map<string, ReplayFixture>;
  constructor(fixtures: ReplayFixture[], private readonly fallback: ExtractorPort = new RulesExtractor()) {
    this.byHash = new Map(fixtures.map((f) => [f.hash, f]));
  }
  async extract(req: ExtractionRequest): Promise<ExtractionResult> {
    const f = this.byHash.get(textHash(req.text));
    if (!f) {
      const r = await this.fallback.extract(req);
      return { ...r, degradedFrom: 'replay' };
    }
    return { mode: 'replay', model: `REPLAY:${f.model}`, promptVersion: f.promptVersion, candidates: parseExtraction(f.args) };
  }
}

/** Wrap an extractor so any failure (LLM disabled by admin, quota, timeout) degrades to rules, never to silence. */
export class FallbackExtractor implements ExtractorPort {
  constructor(private readonly primary: ExtractorPort, private readonly fallback: ExtractorPort = new RulesExtractor()) {}
  async extract(req: ExtractionRequest): Promise<ExtractionResult> {
    try {
      return await this.primary.extract(req);
    } catch (e) {
      const r = await this.fallback.extract(req);
      return { ...r, degradedFrom: 'llm', error: String(e instanceof Error ? e.message : e) };
    }
  }
}
