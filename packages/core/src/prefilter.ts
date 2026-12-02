/**
 * Deterministic pre-filter. No AI. Most comments must exit here at zero cost.
 *
 * A comment is a candidate only if:
 *  1. it was written by an internal author (agent/licensed user, not the reporter or a customer),
 *  2. it is customer-facing (JSM public reply, or a plain Jira comment),
 *  3. some sentence (not a question) contains BOTH commitment language AND a time/version expression.
 */
import { findTemporalExpressions, type TemporalSpan } from './temporal.js';

export interface PrefilterInput {
  text: string;
  author: { accountId: string; isInternal: boolean };
  reporterAccountId?: string | null;
  /** JSM `comment.jsdPublic`. `null` for non-JSM comments (treated as public). */
  isPublic: boolean | null;
}

export type PrefilterReason =
  | 'candidate'
  | 'empty'
  | 'not_internal_author'
  | 'author_is_reporter'
  | 'internal_note'
  | 'no_commitment_language'
  | 'no_time_or_version'
  | 'no_sentence_with_both';

export interface CandidateSentence {
  text: string;
  start: number;
  end: number;
  commitment: string[];
  temporal: TemporalSpan[];
  /** Sentence contains negation / inability language ("can't", "won't", "no ETA"). Passed on; not dropped. */
  negated: boolean;
  /** Sentence contains hedging ("hopefully", "might", "aiming"). */
  hedged: boolean;
}

export interface PrefilterResult {
  pass: boolean;
  reason: PrefilterReason;
  candidates: CandidateSentence[];
}

const COMMITMENT: RegExp[] = [
  /\b(?:we|i|you|it|this|that|they|the fix|the team)(?:'|’)ll\b/gi,
  /\b(?:we|i|it|this|that|they)\s+(?:will|will not|won(?:'|’)t)\b/gi,
  /\bwill\s+(?:be|ship|land|go out|release|deliver|have|send|get|provide|fix|deploy|roll out|include|arrive|update|follow up|share|resolve|come)\b/gi,
  /\b(?:should|is going to|are going to|gonna)\s+(?:be|land|ship|have|go out|arrive)\b/gi,
  /\b(?:expect|expected|expecting|anticipate|anticipated)\b/gi,
  /\b(?:planned|scheduled|slated|targeted|earmarked|lined up)\s+(?:for|in|to)\b/gi,
  /\b(?:we|i)\s+(?:can|could)\s+(?:offer|have|ship|deliver|get|provide|release|support|send)\b/gi,
  /\btargeting\b/gi,
  /\beta\b/gi,
  /\bon track (?:for|to)\b/gi,
  /\b(?:fixed|resolved|included|available|shipping|ships|landing|lands|live|rolling out|going out|coming|part of|addressed)\s+(?:in|with|by|for|on|as of)\b/gi,
  /\b(?:commit(?:ted)?|promise|guarantee)\b/gi,
];

const NEGATION = /\b(?:can(?:'|’)?t|cannot|won(?:'|’)t|unable to|not able to|no eta|don(?:'|’)t have an? (?:date|eta|timeline)|not (?:yet )?(?:planned|scheduled|committed)|no longer|isn(?:'|’)t planned|not on the roadmap)\b/i;
const HEDGE = /\b(?:hopefully|hope|might|may be able|aiming|aim to|ideally|tentatively|possibly|perhaps|if all goes well|fingers crossed)\b/i;

/** Split into sentences, keeping offsets. Splits on terminal punctuation + space, and newlines. */
export function splitSentences(text: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    const atEnd = i === text.length;
    const terminal = ch === '.' || ch === '!' || ch === '?';
    const boundary = atEnd || ch === '\n' || (terminal && (i + 1 === text.length || /\s/.test(text[i + 1]!)));
    if (!boundary) continue;
    const endIdx = terminal ? i + 1 : i;
    const raw = text.slice(start, endIdx);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed) out.push({ text: trimmed, start: start + lead, end: start + lead + trimmed.length });
    start = endIdx;
  }
  return out;
}

function matchesAll(res: RegExp[], s: string): string[] {
  const hits: string[] = [];
  for (const re of res) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s)) !== null) hits.push(m[0]);
  }
  return hits;
}

/** True if the text contains commitment language (shared with the rules extractor). */
export function hasCommitment(text: string): boolean {
  return matchesAll(COMMITMENT, text).length > 0;
}

export function isHedged(text: string): boolean { return HEDGE.test(text); }
export function isNegated(text: string): boolean { return NEGATION.test(text); }

export function prefilter(input: PrefilterInput): PrefilterResult {
  const text = input.text ?? '';
  const none = (reason: PrefilterReason): PrefilterResult => ({ pass: false, reason, candidates: [] });
  if (!text.trim()) return none('empty');
  if (!input.author.isInternal) return none('not_internal_author');
  if (input.reporterAccountId && input.author.accountId === input.reporterAccountId) return none('author_is_reporter');
  if (input.isPublic === false) return none('internal_note');

  const candidates: CandidateSentence[] = [];
  let anyCommit = false;
  let anyTemporal = false;
  for (const s of splitSentences(text)) {
    if (s.text.endsWith('?')) continue;
    const commitment = matchesAll(COMMITMENT, s.text);
    const temporal = findTemporalExpressions(s.text).map((t) => ({ ...t, start: t.start + s.start, end: t.end + s.start }));
    if (commitment.length) anyCommit = true;
    if (temporal.length) anyTemporal = true;
    if (commitment.length && temporal.length) {
      candidates.push({ ...s, commitment, temporal, negated: NEGATION.test(s.text), hedged: HEDGE.test(s.text) });
    }
  }
  if (candidates.length) return { pass: true, reason: 'candidate', candidates };
  if (!anyCommit) return none('no_commitment_language');
  if (!anyTemporal) return none('no_time_or_version');
  return none('no_sentence_with_both');
}
