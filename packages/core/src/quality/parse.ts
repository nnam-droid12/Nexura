/**
 * Reads a customer complaint (email body / request description) against the
 * supplier's catalogue. No AI: exact catalogue matching plus a few patterns.
 */
import type { DefectCode, QCustomer, QLot, QPart } from './types.js';
import { detectDefects } from './defects.js';

export interface Catalogue {
  parts: QPart[];
  lots: Pick<QLot, 'lotNo' | 'partNo'>[];
  customers: QCustomer[];
}

export type MissingField = 'part' | 'lot' | 'quantity' | 'defect' | 'customer';

export interface ParsedComplaint {
  /** Supplier part numbers. */
  partNos: string[];
  /** How each part was recognised. */
  partVia: Record<string, 'supplier_pn' | 'customer_pn' | 'lot'>;
  lotNos: string[];
  /** Lot-like references not in the catalogue (ask the customer / check the label). */
  unknownLots: string[];
  defectQty?: number;
  defects: DefectCode[];
  /** The words that triggered the primary defect code. */
  defectEvidence?: string;
  lineStop: boolean;
  safety: boolean;
  controlledShippingThreat: boolean;
  customerId?: string;
  customerVia?: 'email_domain' | 'customer_pn' | 'name' | 'plant';
  /** Customer plant named in the complaint. */
  plant?: string;
  /** What a human must supply before Nexura can scope containment. */
  missing: MissingField[];
}

/** Uppercase, strip separators: `7741-b` / `7741 B` / `7741B` all → `7741B`. */
export const normRef = (s: string) => s.toUpperCase().replace(/[\s\-_./]/g, '');

const TOKEN = /[A-Za-z0-9][A-Za-z0-9\-_/.]*[A-Za-z0-9]|[A-Za-z0-9]/g;
const LOT_MENTION = /\b(?:lot|batch|heat|coil)\s*(?:no\.?|number|#|code)?\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9\-_/]{2,})/gi;
const QTY_UNITS = /^(?:pcs|pieces|parts|units|rejects?|defective|nonconforming|non-conforming|suspect|bad|nok)$/i;
const NOT_QTY_BEFORE = /^(?:lot|batch|heat|coil|part|pn|p\/n|#|no\.?|line|press|asn|plant|in|within|by|of|at|on|shift)$/;
const NOT_QTY_AFTER = /^(?:h|hr|hrs|hours?|days?|weeks?|months?|am|pm|%|ppm|mm|cm|kg|percent)$/;
const DEFECT_WORDS = ['crack', 'burr', 'rust', 'scratch', 'dent', 'missing', 'damaged', 'oversize', 'undersize', 'wrong', 'mixed', 'loose', 'broken', 'stripped', 'porous', 'split', 'bent', 'deformed'];

interface Tok { raw: string; norm: string; index: number }

function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of text.matchAll(TOKEN)) out.push({ raw: m[0], norm: normRef(m[0]), index: m.index ?? 0 });
  return out;
}

/** Single tokens plus adjacent pairs ("7741 B"), since emails split references. */
function candidates(text: string): Set<string> {
  const ts = tokens(text);
  const set = new Set<string>();
  ts.forEach((t, i) => {
    set.add(t.norm);
    const next = ts[i + 1];
    if (next && next.index - (t.index + t.raw.length) <= 1) set.add(t.norm + next.norm);
  });
  return set;
}

function findQuantity(text: string, partNames: string[]): number | undefined {
  const nouns = new Set(partNames.flatMap((n) => n.toLowerCase().split(/\s+/)).map((w) => w.replace(/s$/, '')));
  const words = text.replace(/[();:]|,(?=\s|$)/g, ' ').split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)$/.test(w)) continue;
    const n = Number(w.replace(/,/g, ''));
    if (!n) continue;
    const prev = (words[i - 1] ?? '').toLowerCase();
    if (NOT_QTY_BEFORE.test(prev)) continue;
    const ahead = words.slice(i + 1, i + 5).map((x) => x.toLowerCase().replace(/[.,!?]+$/, ''));
    if (NOT_QTY_AFTER.test(ahead[0] ?? '')) continue;
    const hit = ahead.some((a) => QTY_UNITS.test(a) || nouns.has(a.replace(/s$/, '')) || DEFECT_WORDS.some((d) => a.startsWith(d)));
    if (hit) return n;
  }
  return undefined;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseComplaint(text: string, cat: Catalogue, opts: { reporterEmail?: string } = {}): ParsedComplaint {
  const cands = candidates(text);
  const partNos: string[] = [];
  const partVia: ParsedComplaint['partVia'] = {};
  let cpnCustomer: string | undefined;
  const addPart = (pn: string, via: 'supplier_pn' | 'customer_pn' | 'lot') => {
    if (!partNos.includes(pn)) { partNos.push(pn); partVia[pn] = via; }
  };

  for (const part of cat.parts) {
    if (cands.has(normRef(part.partNo))) addPart(part.partNo, 'supplier_pn');
    for (const [cust, cpn] of Object.entries(part.customerPartNos ?? {})) {
      if (cands.has(normRef(cpn))) { addPart(part.partNo, 'customer_pn'); cpnCustomer ??= cust; }
    }
  }

  const lotNos: string[] = [];
  for (const lot of cat.lots) {
    if (cands.has(normRef(lot.lotNo)) && !lotNos.includes(lot.lotNo)) { lotNos.push(lot.lotNo); addPart(lot.partNo, 'lot'); }
  }
  const knownLotNorms = new Set(cat.lots.map((l) => normRef(l.lotNo)));
  const knownPartNorms = new Set(cat.parts.flatMap((p) => [normRef(p.partNo), ...Object.values(p.customerPartNos ?? {}).map(normRef)]));
  const unknownLots: string[] = [];
  for (const m of text.matchAll(LOT_MENTION)) {
    const ref = m[1]!.replace(/[.,]+$/, '');
    const n = normRef(ref);
    if (!/\d/.test(ref) || knownLotNorms.has(n) || knownPartNorms.has(n)) continue;
    if (!unknownLots.includes(ref)) unknownLots.push(ref);
  }

  const hits = detectDefects(text);
  const defects = hits.map((h) => h.code);
  const partNames = cat.parts.filter((p) => partNos.includes(p.partNo)).map((p) => p.name);
  const defectQty = findQuantity(text, partNames.length ? partNames : cat.parts.map((p) => p.name));

  let customerId: string | undefined;
  let customerVia: ParsedComplaint['customerVia'];
  const domain = opts.reporterEmail?.split('@')[1]?.toLowerCase();
  if (domain) {
    const c = cat.customers.find((x) => x.emailDomains.some((d) => domain === d.toLowerCase() || domain.endsWith(`.${d.toLowerCase()}`)));
    if (c) { customerId = c.id; customerVia = 'email_domain'; }
  }
  if (!customerId && cpnCustomer && cat.customers.some((c) => c.id === cpnCustomer)) { customerId = cpnCustomer; customerVia = 'customer_pn'; }
  const mentions = (phrase: string) => new RegExp(`\\b${escapeRe(phrase)}\\b`, 'i').test(text);
  if (!customerId) {
    const c = cat.customers.find((x) => [x.name, ...(x.aliases ?? [])].some(mentions));
    if (c) { customerId = c.id; customerVia = 'name'; }
  }
  let plant: string | undefined;
  for (const c of cat.customers) {
    const hit = c.plants.find(mentions);
    if (hit && (!customerId || customerId === c.id)) {
      plant = hit;
      if (!customerId) { customerId = c.id; customerVia = 'plant'; }
      break;
    }
  }

  const missing: MissingField[] = [];
  if (!partNos.length) missing.push('part');
  if (!lotNos.length) missing.push('lot');
  if (defectQty === undefined) missing.push('quantity');
  if (!defects.length) missing.push('defect');
  if (!customerId) missing.push('customer');

  return {
    partNos, partVia, lotNos, unknownLots, defectQty, defects,
    defectEvidence: hits[0]?.text,
    lineStop: /\bline\s+(?:stop(?:page|ped)?|down)\b|\bstopped\s+(?:our|the)\s+line\b|\bline\s+is\s+(?:down|stopped)\b/i.test(text),
    safety: /\bsafety\b|\bspecial\s+characteristic\b|\bcritical\s+characteristic\b|\b(?:SC|CC)\s+(?:feature|characteristic|dimension)\b/i.test(text),
    controlledShippingThreat: /\bcontrolled\s+shipping\b|\bCS[\s-]?[12]\b|\bnew\s+business\s+hold\b/i.test(text),
    customerId, customerVia, plant, missing,
  };
}
