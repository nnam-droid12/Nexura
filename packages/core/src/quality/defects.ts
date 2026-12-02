/** Defect taxonomy: plain-language complaint words → a defect code. Deterministic. */
import type { DefectCode } from './types.js';

export const DEFECT_LABEL: Record<DefectCode, string> = {
  crack: 'Crack / fracture',
  burr: 'Burr / sharp edge',
  dimensional: 'Dimensional / out of tolerance',
  missing_feature: 'Missing feature',
  weld: 'Weld defect',
  thread: 'Thread defect',
  corrosion: 'Corrosion',
  contamination: 'Contamination',
  mixed_parts: 'Mixed / wrong parts',
  label: 'Label / packaging / count',
  cosmetic: 'Cosmetic (scratch, dent)',
  porosity: 'Porosity',
  other: 'Other',
};

/** Ordered: more specific patterns first, so "missing weld nut" is a missing feature, not a weld defect. */
const PATTERNS: [DefectCode, RegExp][] = [
  ['missing_feature', /\bmissing\s+(?:the\s+)?(?:weld[\s-]?nuts?|nuts?|holes?|pierce|clips?|threads?|features?|studs?|rivets?|tabs?)\b|\bnot\s+pierced\b|\bno\s+(?:hole|weld[\s-]?nut|stud)\b/i],
  ['thread', /\bstripped\s+threads?\b|\bthreads?\s+(?:damaged|stripped|missing)\b|\bcross[\s-]?thread(?:ed)?\b/i],
  ['crack', /\bcrack(?:s|ed|ing)?\b|\bfractur(?:e|ed|es)\b|\bsplit(?:s|ting)?\b|\bnecking\b/i],
  ['weld', /\bweld(?:s|ed|ing)?\b.{0,20}\b(?:off|loose|weak|fail(?:ed|ure)?|broke(?:n)?|spatter|porous|incomplete)\b|\b(?:poor|cold|weak|bad)\s+welds?\b/i],
  ['porosity', /\bporosity\b|\bporous\b|\bblow\s?holes?\b/i],
  ['dimensional', /\bout\s+of\s+(?:tolerance|spec(?:ification)?)\b|\b(?:over|under)[\s-]?sized?\b|\bdimension(?:al|s)?\b|\b(?:won't|wont|doesn't|doesnt|does\s+not|do\s+not|don't|will\s+not)\s+fit\b|\bhole\s+position\b|\bflatness\b|\bmis[\s-]?aligned\b|\bwarp(?:ed|age)?\b/i],
  ['burr', /\bburrs?\b|\bsharp\s+edges?\b|\bslivers?\b/i],
  ['corrosion', /\brust(?:y|ed|ing)?\b|\bcorro(?:sion|ded)\b|\boxidi[sz](?:ed|ation)\b/i],
  ['contamination', /\bcontaminat(?:ed|ion)\b|\boily\b|\boil\s+residue\b|\bdebris\b|\bswarf\b|\bmetal\s+chips\b|\bdirty\b/i],
  ['mixed_parts', /\bmixed\s+parts?\b|\bwrong\s+parts?\b|\bmix[\s-]?up\b|\bforeign\s+parts?\b|\bmixed\s+(?:lh|rh|left|right)\b/i],
  ['label', /\blabels?\b|\bbarcodes?\b|\bpackaging\b|\bshort\s+(?:shipped|count)\b|\bwrong\s+(?:quantity|count)\b/i],
  ['cosmetic', /\bscratch(?:es|ed)?\b|\bdent(?:s|ed)?\b|\bcosmetic\b|\bpaint\s+(?:defect|run|chip)s?\b/i],
];

export interface DefectHit { code: DefectCode; index: number; text: string }

/** All defect codes mentioned, in order of first appearance. */
export function detectDefects(text: string): DefectHit[] {
  const hits: DefectHit[] = [];
  for (const [code, re] of PATTERNS) {
    const m = re.exec(text);
    if (m) hits.push({ code, index: m.index, text: m[0] });
  }
  const byCode = new Map(hits.map((h) => [h.code, h]));
  // a weld nut that is merely "missing" must not also count as a weld defect
  const mf = byCode.get('missing_feature');
  if (mf && byCode.has('weld') && /weld[\s-]?nut/i.test(mf.text)) byCode.delete('weld');
  return [...byCode.values()].sort((a, b) => a.index - b.index);
}
