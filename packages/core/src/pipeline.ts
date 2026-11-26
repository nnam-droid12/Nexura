/**
 * The comment pipeline: normalise → pre-filter → extract (candidates only) → verify.
 * Pure orchestration over injected ports; the Forge consumer and the eval harness both call this.
 */
import { adfToText, type AdfNode } from './adf.js';
import type { ExtractionResult, ExtractorPort } from './extractor.js';
import { prefilter, type PrefilterResult } from './prefilter.js';
import type { PromiseState, VersionInfo } from './types.js';
import { verifyCandidate, type IssueContext, type VerifiedCandidate } from './verifier.js';

export interface CommentInput {
  body: AdfNode | string;
  author: { accountId: string; isInternal: boolean };
  reporterAccountId?: string | null;
  isPublic: boolean | null;
  madeAt: string;
  timeZone: string;
  issue: IssueContext;
  knownIssueKeys?: ReadonlySet<string>;
  versions?: VersionInfo[];
}

export interface PipelineOutput {
  text: string;
  prefilter: PrefilterResult;
  extraction?: ExtractionResult;
  /** Verified candidates that became promises (accept → open, confirm → needs_confirmation). */
  promises: (VerifiedCandidate & { initialState: PromiseState })[];
  /** Everything the verifier rejected, with reasons: kept for the eval and for debugging, never shown as promises. */
  rejected: VerifiedCandidate[];
}

export async function processComment(input: CommentInput, extractor: ExtractorPort): Promise<PipelineOutput> {
  const text = adfToText(input.body);
  const pf = prefilter({
    text,
    author: input.author,
    ...(input.reporterAccountId !== undefined ? { reporterAccountId: input.reporterAccountId } : {}),
    isPublic: input.isPublic,
  });
  if (!pf.pass) return { text, prefilter: pf, promises: [], rejected: [] };

  const extraction = await extractor.extract({ text, candidates: pf.candidates });
  const promises: PipelineOutput['promises'] = [];
  const rejected: VerifiedCandidate[] = [];
  const seen = new Set<string>();
  for (const candidate of extraction.candidates) {
    const v = verifyCandidate({
      candidate,
      text,
      author: input.author,
      ...(input.reporterAccountId !== undefined ? { reporterAccountId: input.reporterAccountId } : {}),
      madeAt: input.madeAt,
      timeZone: input.timeZone,
      issue: input.issue,
      ...(input.knownIssueKeys ? { knownIssueKeys: input.knownIssueKeys } : {}),
      ...(input.versions ? { versions: input.versions } : {}),
    });
    if (v.verdict === 'reject') { rejected.push(v); continue; }
    const key = `${v.quoteOffsets!.start}:${v.quoteOffsets!.end}`;
    // Overlapping quotes (model returned the same promise twice, or nested spans) keep the first.
    if (seen.has(key) || promises.some((p) => overlaps(p.quoteOffsets!, v.quoteOffsets!))) continue;
    seen.add(key);
    promises.push({ ...v, initialState: v.verdict === 'accept' ? 'open' : 'needs_confirmation' });
  }
  return { text, prefilter: pf, extraction, promises, rejected };
}

function overlaps(a: { start: number; end: number }, b: { start: number; end: number }) {
  return a.start < b.end && b.start < a.end;
}
