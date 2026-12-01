/**
 * Customer inquiries about commitments ("you promised …", "is it still happening?").
 * Deterministic: a pattern decides whether the customer is asking about a commitment,
 * and token overlap decides which recorded promises it is about. Nexura never guesses a match.
 */

const ASKING: RegExp[] = [
  /\byou(?:'ve| have)? (?:promised|said|told us|committed|confirmed)\b/i,
  /\b(?:we were|i was|we've been|we have been) (?:told|promised|assured)\b/i,
  /\b(?:was|were) (?:promised|supposed to)\b/i,
  /\bis (?:it|this|that) still\b/i,
  /\bstill (?:on track|happening|planned|coming|scheduled|expected)\b/i,
  /\b(?:any|an) (?:update|news|eta)\b/i,
  /\b(?:status|update) on\b/i,
  /\bwhen (?:will|can|is|are|do|does|should)\b/i,
  /\bwhat(?:'s| is) the (?:eta|timeline|status|latest)\b/i,
  /\bhas (?:it|this|that|the [a-z ]+) (?:been )?(?:shipped|released|fixed|delivered)\b/i,
  /\b(?:following|follow) up\b/i,
  /\bchecking in\b/i,
];

export function asksAboutCommitment(text: string): boolean {
  const t = text ?? '';
  return ASKING.some((re) => re.test(t));
}

const STOP = new Set(
  ('a an and are as at be been being but by can could did do does for from had has have hi hello how i if in into is it its ' +
    'just let me more my no not now of on or our please regards so still than thanks thank that the their them then there these ' +
    'they this those to too up us was we were what when where which who will with would you your yours team best dear hey ' +
    'promised promise told said update news eta status happening track planned coming scheduled expected ship ships shipped ' +
    'release released fix fixed deliver delivered q1 q2 q3 q4 week month quarter year day today tomorrow friday monday follow ' +
    'following checking check new also any get got going one two three')
    .split(/\s+/),
);

/** Lowercase content words, lightly stemmed ("exports" → "export", "mapping" → "mapp"). */
export function topicTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of (text ?? '').toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? []) {
    if (STOP.has(raw)) continue;
    let w = raw.replace(/-/g, '');
    w = w.replace(/(?:ies)$/, 'y').replace(/(?:ing|ed|es|s)$/, '');
    if (w.length >= 3 && !STOP.has(w)) out.add(w);
  }
  return out;
}

export interface InquiryCandidate {
  id: string;
  /** The promise quote plus the titles of the work it depends on. */
  text: string;
}

export interface InquiryMatch { id: string; score: number; matchedOn: string[] }

/**
 * Rank candidate promises by distinctive word overlap with the customer's message.
 * A match needs at least `minShared` shared content words (default 2), or 1 rare word
 * that no other candidate has.
 */
export function matchInquiry(message: string, candidates: InquiryCandidate[], minShared = 2): InquiryMatch[] {
  const msg = topicTokens(message);
  if (!msg.size || !candidates.length) return [];
  const tokenSets = candidates.map((c) => topicTokens(c.text));
  const df = new Map<string, number>();
  for (const set of tokenSets) for (const w of set) df.set(w, (df.get(w) ?? 0) + 1);
  const n = candidates.length;
  const results: InquiryMatch[] = [];
  candidates.forEach((c, i) => {
    const shared = [...tokenSets[i]!].filter((w) => msg.has(w));
    if (!shared.length) return;
    const unique = shared.filter((w) => (df.get(w) ?? 0) === 1);
    if (shared.length < minShared && !(n > 1 && unique.length >= 1)) return;
    const score = shared.reduce((s, w) => s + Math.log(1 + n / (df.get(w) ?? 1)), 0);
    results.push({ id: c.id, score: Math.round(score * 100) / 100, matchedOn: shared.sort() });
  });
  return results.sort((a, b) => b.score - a.score);
}
