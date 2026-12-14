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
import { lineStopPlan, mergeLineSupply, type CustomerReply, type LineStopPlan, type Logistics } from './linestop.js';
import { escapeCost, type CostRates, type EscapeCost } from './cost.js';
import { checkLabelAgainstText, type LabelCheck, type LabelFacts } from './label.js';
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
  /** Sort crew, truck and production times for the line-stop countdown. */
  logistics?: Partial<Logistics>;
  /** Money rates for the cost of poor quality. */
  rates?: Partial<CostRates>;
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
  /** What the label photos added or contradicted. */
  labels: { file: string; facts: LabelFacts }[];
  labelCheck: LabelCheck;
  /** When the customer's line runs out of good parts, and whether good parts get there first. */
  lineStop: LineStopPlan | null;
  /** Cost of poor quality: so far and at risk. */
  cost: EscapeCost | null;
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
  /** Facts decoded from label photos attached to the complaint. */
  labels?: { file: string; facts: LabelFacts }[];
  /** The customer's later email replies; their stock figures update the line-stop countdown. */
  replies?: CustomerReply[];
}): EscapeAnalysis {
  const w = args.world;
  const parsed = parseComplaint(args.text, { parts: w.parts, lots: w.lots, customers: w.customers }, { reporterEmail: args.reporterEmail });
  const o = args.overrides ?? {};
  const labels = args.labels ?? [];
  const ourPart = (pn: string) => w.parts.find((p) => p.partNo === pn || Object.values(p.customerPartNos ?? {}).includes(pn))?.partNo;
  const labelCheck = checkLabelAgainstText(labels, parsed, ourPart);
  // A label can identify what the email did not: lot, part (customer's number), quantity in the box.
  const labelLots = labelCheck.addedLots.filter((l) => w.lots.some((x) => x.lotNo === l));
  const labelPart = labels.map((l) => (l.facts.partNo ? ourPart(l.facts.partNo) : undefined)).find(Boolean);
  const labelCustomer = labelPart ? Object.keys(w.parts.find((p) => p.partNo === labelPart)?.customerPartNos ?? {})[0] : undefined;
  const customerId = o.customerId ?? parsed.customerId ?? (labelCustomer && w.customers.some((c) => c.id === labelCustomer) ? labelCustomer : undefined);
  const lotNos = o.lotNos ?? (parsed.lotNos.length ? parsed.lotNos : labelLots);
  const partNo = o.partNo ?? parsed.partNos[0] ?? labelPart ?? w.lots.find((l) => lotNos.includes(l.lotNo))?.partNo;
  const defect = o.defect ?? parsed.defects[0] ?? 'other';
  const customer = w.customers.find((c) => c.id === customerId);
  const filled = new Set([...(lotNos.length ? ['lot'] : []), ...(partNo ? ['part'] : []), ...(customer ? ['customer'] : [])]);
  const questions = [
    ...parsed.missing.filter((m) => !filled.has(m) && !(m === 'quantity' && o.defectQty !== undefined)).map((m) => QUESTION[m]!),
    ...labelCheck.mismatches.map((m) => `${m} Which is right?`),
  ];

  if (!partNo || !customer) {
    return { parsed, escape: null, exposure: null, clocks: [], scorecard: null, recurrence: null, actions: [], questions, labels, labelCheck, lineStop: null, cost: null };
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
  const supply = mergeLineSupply(args.text, args.replies);
  const lineStop = lineStopPlan({
    escape, customerName: customer.name, supply, lineStopReported: parsed.lineStop, exposure: ex,
    lots: w.lots, shipments: w.shipments, stock: w.stock, calendar: w.calendar, logistics: w.logistics, now: args.now,
  });
  // Ask about stock when the customer hinted at it (line stop, usage) or the part is safety-critical.
  if (lineStop.question && (parsed.lineStop || parsed.safety || supply.usagePerHour !== undefined)) questions.push(lineStop.question);
  const cost = escapeCost({
    escape, part: w.parts.find((p) => p.partNo === partNo), customer, analysis: { exposure: ex, lineStop },
    rates: { sortRatePerHour: w.logistics?.sortRatePerHour, ...w.rates },
  });
  return { parsed, escape, exposure: ex, clocks, scorecard, recurrence: rec, actions, questions, labels, labelCheck, lineStop, cost };
}
