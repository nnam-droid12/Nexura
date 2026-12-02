/**
 * Shipping-label data from barcodes (and label text), deterministic.
 *
 * Automotive container labels (AIAG B-10, Odette / VDA 4902, Global Transport Label) encode
 * each field behind an ANSI MH10.8.2 data identifier:
 *   P  customer part number      Q  quantity        V  supplier id
 *   S  serial (license plate)   1T  lot / batch     2P  engineering change level
 * 2D symbols wrap them in the ISO/IEC 15434 envelope: `[)>␞06␝P…␝Q…␝1T…␞␄`.
 * Linear symbols carry one field each; some printers drop the identifier on the lot barcode,
 * so a bare value is classified only when it matches a known catalogue reference.
 */
import { normRef } from './parse.js';

export interface LabelFacts {
  partNo?: string;
  qty?: number;
  lotNo?: string;
  supplier?: string;
  serial?: string;
  /** Raw decoded strings, for the audit trail. */
  raw: string[];
}

const RS = '\u001e';
const GS = '\u001d';
const EOT = '\u0004';

/** Split one decoded symbol into data-identifier fields. */
function fields(decoded: string): string[] {
  const s = decoded.replace(/^\[\)>/, '').replace(new RegExp(`[${RS}${EOT}]`, 'g'), GS);
  return s.split(GS).map((f) => f.trim()).filter(Boolean).filter((f) => !/^0\d$/.test(f)); // drop the "06" format header
}

const DI: [RegExp, keyof Omit<LabelFacts, 'raw'>][] = [
  [/^1T(.+)$/i, 'lotNo'],
  [/^2P(.+)$/i, 'partNo'], // engineering level → treat as part reference only if nothing else
  [/^P(.+)$/i, 'partNo'],
  [/^Q(\d+)$/i, 'qty'],
  [/^V(.+)$/i, 'supplier'],
  [/^[1-9]?S(.+)$/i, 'serial'],
];

export function parseLabel(decoded: string[], known: { lots?: string[]; parts?: string[] } = {}): LabelFacts {
  const out: LabelFacts = { raw: decoded };
  const lots = new Map((known.lots ?? []).map((l) => [normRef(l), l]));
  const parts = new Map((known.parts ?? []).map((p) => [normRef(p), p]));
  for (const d of decoded) {
    for (const f of fields(d)) {
      // A bare value that is exactly a known lot or part number.
      const bare = normRef(f);
      if (lots.has(bare)) { out.lotNo ??= lots.get(bare); continue; }
      if (parts.has(bare)) { out.partNo ??= parts.get(bare); continue; }
      for (const [re, key] of DI) {
        const m = re.exec(f);
        if (!m) continue;
        const v = m[1]!.trim();
        if (key === 'qty') out.qty ??= Number(v);
        else if (key === 'lotNo') out.lotNo ??= lots.get(normRef(v)) ?? v;
        else if (key === 'partNo') out.partNo ??= parts.get(normRef(v)) ?? v;
        else if (key === 'supplier') out.supplier ??= v;
        else if (key === 'serial') out.serial ??= v;
        break;
      }
    }
  }
  return out;
}

export interface LabelCheck {
  /** Lots read from labels that are not mentioned in the complaint text. */
  addedLots: string[];
  /** Disagreements between what the customer typed and what the label says. */
  mismatches: string[];
}

/** Compare label facts with what the complaint text said. */
export function checkLabelAgainstText(labels: { file: string; facts: LabelFacts }[], text: { lotNos: string[]; partNos: string[] }, partOfCustomerPn: (pn: string) => string | undefined): LabelCheck {
  const addedLots: string[] = [];
  const mismatches: string[] = [];
  for (const { file, facts } of labels) {
    if (facts.lotNo) {
      if (!text.lotNos.length) addedLots.push(facts.lotNo);
      else if (!text.lotNos.some((l) => normRef(l) === normRef(facts.lotNo!))) mismatches.push(`The email says lot ${text.lotNos.join(', ')}, but the label in ${file} says lot ${facts.lotNo}.`);
    }
    if (facts.partNo && text.partNos.length) {
      const ours = partOfCustomerPn(facts.partNo) ?? facts.partNo;
      if (!text.partNos.some((p) => normRef(p) === normRef(ours))) mismatches.push(`The email names part ${text.partNos.join(', ')}, but the label in ${file} says part ${facts.partNo}.`);
    }
  }
  return { addedLots: [...new Set(addedLots)], mismatches };
}
