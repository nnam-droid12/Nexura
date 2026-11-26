/**
 * The verifier: "code proves". Every claim from the extractor is checked here.
 * The model only proposes {quote, promisedByRaw, isConditional, confidence, targetMention}.
 * Kind, deadline, target and initial state are all decided by code.
 */
import { normaliseWithMap } from './adf.js';
import { civilInZone } from './civil.js';
import { findTemporalExpressions, resolveTemporal, toPromisedBy, type TemporalContext, type TemporalFailure } from './temporal.js';
import type { PromiseKind, PromisedBy, PromiseTarget, TargetResolution, VersionInfo } from './types.js';

/** What the extractor (LLM, rules, or replay fixture) proposes. */
export interface ExtractedCandidate {
  quote: string;
  promisedByRaw?: string;
  kind?: PromiseKind;
  targetMention?: string;
  isConditional?: boolean;
  confidence: number;
}

export interface IssueContext {
  key: string;
  projectKey: string;
  parentKey?: string | null;
  /** Keys of linked work items (any link type), e.g. the dev issue a support ticket is linked to. */
  linkedKeys: string[];
  /** Parent (epic) of each linked key, when known. */
  linkedParents?: Record<string, string | null | undefined>;
}

export interface VerifyInput {
  candidate: ExtractedCandidate;
  /** Plain text of the comment (output of adfToText). */
  text: string;
  author: { accountId: string; isInternal: boolean };
  reporterAccountId?: string | null;
  madeAt: string;
  timeZone: string;
  issue: IssueContext;
  /** Issue keys that the app has confirmed exist (for explicitly mentioned keys). */
  knownIssueKeys?: ReadonlySet<string>;
  versions?: VersionInfo[];
  dateOrder?: TemporalContext['dateOrder'];
  thresholds?: { reject: number; confirm: number };
}

export type Verdict = 'accept' | 'confirm' | 'reject';

export interface VerifiedCandidate {
  verdict: Verdict;
  /** Machine-readable reason codes, in the order they were found. */
  reasons: VerifyReason[];
  quote?: string;
  quoteOffsets?: { start: number; end: number };
  promiseKind?: PromiseKind;
  promisedBy?: PromisedBy;
  target?: PromiseTarget;
  targetResolution?: TargetResolution;
  confidence: number;
}

export type VerifyReason =
  | 'quote_not_verbatim'
  | 'quote_empty'
  | 'author_not_internal'
  | 'author_is_reporter'
  | 'below_reject_threshold'
  | 'low_confidence'
  | 'hedged'
  | 'negated'
  | 'question'
  | `date_${TemporalFailure}`
  | 'conditional'
  | 'target_unresolved';

const DEFAULTS = { reject: 0.2, confirm: 0.5 };
const CONDITIONAL = /\b(?:if|once|assuming|provided(?: that)?|pending|as long as|subject to|unless|depending on)\b/i;
const HEDGE = /\b(?:hopefully|hope|might|may be able|aiming|aim to|ideally|tentatively|possibly|perhaps|fingers crossed|no promises)\b/i;
const NEGATION = /\b(?:can(?:'|’)?t|cannot|won(?:'|’)t|will not|unable to|not able to|no eta|no longer|not (?:yet )?(?:planned|scheduled|committed))\b/i;
const ISSUE_KEY = /\b[A-Z][A-Z0-9_]{1,9}-\d+\b/g;

/** Locate `quote` verbatim (after whitespace/typography normalisation) in `text`; offsets are into `text`. */
export function locateQuote(text: string, quote: string): { start: number; end: number } | null {
  const t = normaliseWithMap(text);
  const q = normaliseWithMap(quote).norm.replace(/^["'\s]+|["'\s]+$/g, '');
  if (!q) return null;
  const at = t.norm.indexOf(q);
  if (at < 0) return null;
  const start = t.map[at]!;
  const end = t.map[at + q.length - 1]! + 1;
  return { start, end };
}

export function verifyCandidate(input: VerifyInput): VerifiedCandidate {
  const th = input.thresholds ?? DEFAULTS;
  const reasons: VerifyReason[] = [];
  const { candidate } = input;
  const confidence = Math.max(0, Math.min(1, Number.isFinite(candidate.confidence) ? candidate.confidence : 0));
  const reject = (r: VerifyReason): VerifiedCandidate => ({ verdict: 'reject', reasons: [...reasons, r], confidence });

  // 1. Author: never a promise by us unless an internal, non-reporter wrote it.
  if (!input.author.isInternal) return reject('author_not_internal');
  if (input.reporterAccountId && input.author.accountId === input.reporterAccountId) return reject('author_is_reporter');

  // 2. Quote must exist word for word.
  if (!candidate.quote?.trim()) return reject('quote_empty');
  const offsets = locateQuote(input.text, candidate.quote);
  if (!offsets) return reject('quote_not_verbatim');
  const quote = input.text.slice(offsets.start, offsets.end);
  if (confidence < th.reject) return reject('below_reject_threshold');
  if (quote.trim().endsWith('?')) return reject('question');

  // 3. Deadline: parsed by code from the verified quote. The model's raw span is used only if it is inside the quote.
  const today = civilInZone(input.madeAt, input.timeZone);
  const ctx: TemporalContext = {
    today,
    ...(input.versions ? { versions: input.versions } : {}),
    projectKey: input.issue.projectKey,
    ...(input.dateOrder ? { dateOrder: input.dateOrder } : {}),
  };
  // The model's raw span is trusted only if it is inside the quote AND is itself a time/version expression.
  const rawInQuote =
    candidate.promisedByRaw && locateQuote(quote, candidate.promisedByRaw) && findTemporalExpressions(candidate.promisedByRaw).length > 0
      ? candidate.promisedByRaw
      : undefined;
  const spans = findTemporalExpressions(quote);
  const raw = rawInQuote ?? (spans.length ? spans.map((s) => s.raw).join(' / ') : quote);
  const resolution = resolveTemporal(rawInQuote ?? quote, ctx);
  const promisedBy = toPromisedBy(raw, resolution);
  // No time or version anywhere in the quote: not a trackable promise (mirrors the pre-filter rule).
  if (!resolution.ok && resolution.reason === 'no_expression') return reject('date_no_expression');
  if (!resolution.ok) reasons.push(`date_${resolution.reason}`);

  // 4. Language checks (code, not model): conditional / hedged / negated.
  const conditional = candidate.isConditional === true || CONDITIONAL.test(quote);
  if (conditional) reasons.push('conditional');
  if (HEDGE.test(quote)) reasons.push('hedged');
  if (NEGATION.test(quote)) reasons.push('negated');
  if (confidence < th.confirm) reasons.push('low_confidence');

  // 5. Target resolution, in priority order.
  const { target, targetResolution } = resolveTarget(input, quote, promisedBy);
  if (targetResolution === 'unresolved') reasons.push('target_unresolved');

  const promiseKind: PromiseKind = conditional ? 'conditional' : resolution.kind;
  const needsHuman = reasons.some((r) => r !== 'conditional');
  return {
    verdict: needsHuman ? 'confirm' : 'accept',
    reasons,
    quote,
    quoteOffsets: offsets,
    promiseKind,
    promisedBy,
    target,
    targetResolution,
    confidence,
  };
}

/**
 * Priority: explicitly mentioned issue key → a single linked work item (support ticket → dev issue)
 * → the issue the comment is on. Versions are always attached when the promise names one.
 */
export function resolveTarget(
  input: Pick<VerifyInput, 'issue' | 'knownIssueKeys' | 'candidate'>,
  quote: string,
  promisedBy: PromisedBy,
): { target: PromiseTarget; targetResolution: TargetResolution } {
  const target: PromiseTarget = {};
  if (promisedBy.versionId) target.versionId = promisedBy.versionId;

  const mentioned = [...`${quote} ${input.candidate.targetMention ?? ''}`.matchAll(ISSUE_KEY)]
    .map((m) => m[0])
    .filter((k) => k !== input.issue.key && (input.knownIssueKeys?.has(k) ?? false));
  const unique = [...new Set(mentioned)];
  if (unique.length === 1) {
    target.workItemKey = unique[0]!;
    const parent = input.issue.linkedParents?.[unique[0]!];
    if (parent) target.epicKey = parent;
    return { target, targetResolution: 'explicit_link' };
  }
  const links = [...new Set(input.issue.linkedKeys)];
  if (links.length === 1) {
    target.workItemKey = links[0]!;
    const parent = input.issue.linkedParents?.[links[0]!];
    if (parent) target.epicKey = parent;
    return { target, targetResolution: 'graph_path' };
  }
  if (!input.issue.key) return { target, targetResolution: 'unresolved' };
  // Several links and no explicit mention: we cannot tell which one the promise rides on.
  if (links.length > 1 && !target.versionId) {
    target.workItemKey = input.issue.key;
    return { target, targetResolution: 'unresolved' };
  }
  target.workItemKey = input.issue.key;
  if (input.issue.parentKey) target.epicKey = input.issue.parentKey;
  return { target, targetResolution: 'same_issue' };
}
