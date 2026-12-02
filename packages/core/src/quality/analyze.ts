/**
 * One call from complaint to everything Nexura shows: parsed facts, containment scope,
 * clocks, scorecard impact, recurrence and immediate actions. Pure and deterministic.
 */
import { immediateActions, type ActionItem } from './actions.js';
import { escapeClocks, type ClockStatus } from './clocks.js';
import { parseComplaint, type ParsedComplaint } from './parse.js';
import { recurrence, type Recurrence } from './recurrence.js';
import { scorecardImpact, type ScorecardImpact } from './scorecard.js';
import { DEFAULT_SUSPECT_POLICY, exposure, suspectLots, type Exposure, type SuspectPolicy } from './trace.js';
import type { DefectCode, QCustomer, QEscape, QLot, QPart, QShipment, QStock, WorkCalendar } from './types.js';

export interface QualityWorld {
  parts: QPart[];
  lots: QLot[];
  shipments: QShipment[];
  stock: QStock[];
  customers: QCustomer[];
  escapes: QEscape[];
  calendar: WorkCalendar;
  policy?: SuspectPolicy;
}

export interface EscapeAnalysis {
  parsed: ParsedComplaint;
  /** The escape record as Nexura would store it (null when part or customer is unknown). */
  escape: QEscape | null;
  exposure: Exposure | null;
  clocks: ClockStatus[];
  scorecard: ScorecardImpact | null;
  recurrence: Recurrence | null;
  actions: ActionItem[];
  /** Questions to ask the customer before containment can be fully scoped. */
  questions: string[];
}

const QUESTION: Record<string, string> = {
  part: 'Which part number is affected (yours or ours)?',
  lot: 'Which lot / batch numbers are on the labels of the affected parts?',
  quantity: 'How many nonconforming parts have you found so far?',
  defect: 'What exactly is wrong with the parts (photos help)?',
  customer: 'Which plant found the parts?',
};

export function analyzeEscape(args: {
  id: string;
  text: string;
  reporterEmail?: string;
  /** When the complaint was received (starts the clocks). */
  reportedAt: string;
  now: string | Date;
  world: QualityWorld;
  /** Overrides from a human (e.g. a lot confirmed later). */
  overrides?: { customerId?: string; partNo?: string; lotNos?: string[]; defectQty?: number; defect?: DefectCode; plant?: string };
  issueKey?: string;
  milestones?: Pick<QEscape, 'containedAt' | 'interimAt' | 'closedAt'>;
}): EscapeAnalysis {
  const w = args.world;
  const parsed = parseComplaint(args.text, { parts: w.parts, lots: w.lots, customers: w.customers }, { reporterEmail: args.reporterEmail });
  const o = args.overrides ?? {};
  const customerId = o.customerId ?? parsed.customerId;
  const lotNos = o.lotNos ?? parsed.lotNos;
  const partNo = o.partNo ?? parsed.partNos[0] ?? w.lots.find((l) => lotNos.includes(l.lotNo))?.partNo;
  const defect = o.defect ?? parsed.defects[0] ?? 'other';
  const customer = w.customers.find((c) => c.id === customerId);
  const questions = parsed.missing.filter((m) => !(m === 'lot' && o.lotNos?.length) && !(m === 'customer' && o.customerId) && !(m === 'part' && o.partNo) && !(m === 'quantity' && o.defectQty !== undefined)).map((m) => QUESTION[m]!);

  if (!partNo || !customer) {
    return { parsed, escape: null, exposure: null, clocks: [], scorecard: null, recurrence: null, actions: [], questions };
  }

  const reportedLots = lotNos.length ? lotNos : [];
  const firstLot = w.lots.find((l) => reportedLots.includes(l.lotNo));
  const escape: QEscape = {
    id: args.id,
    customerId: customer.id,
    plant: o.plant ?? parsed.plant,
    partNo,
    lotNos: reportedLots,
    defect,
    defectQty: o.defectQty ?? parsed.defectQty,
    reportedAt: args.reportedAt,
    line: firstLot?.line ?? w.parts.find((p) => p.partNo === partNo)?.line,
    issueKey: args.issueKey,
    ...args.milestones,
  };

  const suspects = suspectLots(reportedLots, w.lots, w.policy ?? DEFAULT_SUSPECT_POLICY);
  const ex = suspects.length ? exposure(suspects, w.shipments, w.stock) : null;
  const clocks = escapeClocks(escape, customer.csr, w.calendar, args.now);
  const scorecard = scorecardImpact({ customerId: customer.id, csr: customer.csr, shipments: w.shipments, escapes: w.escapes, current: escape, now: args.now });
  const rec = recurrence(escape, w.escapes);
  const actions = ex
    ? immediateActions({ exposure: ex, clocks, customers: w.customers, parts: w.parts, flags: parsed, recurrence: rec, reportingCustomerId: customer.id })
    : [];
  return { parsed, escape, exposure: ex, clocks, scorecard, recurrence: rec, actions, questions };
}
