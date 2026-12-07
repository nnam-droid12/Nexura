/**
 * Cost of poor quality (COPQ) for one escape: what it costs so far and what is at risk.
 * No estimates beyond the supplier's own rates: part cost, sort labour, premium freight and
 * the customer's complaint fee and line-stop charge (from their requirements). Unknown rates
 * are left out and named, so the total never pretends to be complete.
 */
import type { EscapeAnalysis } from './analyze.js';
import type { QCustomer, QEscape, QPart } from './types.js';

export interface CostRates {
  currency: string;
  /** Sort labour per crew-hour. */
  sortCostPerHour: number;
  /** One premium (express) freight run to a customer plant. */
  premiumFreight: number;
  /** Parts one sort crew checks per hour. */
  sortRatePerHour: number;
}

export const DEFAULT_RATES: CostRates = { currency: '£', sortCostPerHour: 45, premiumFreight: 1800, sortRatePerHour: 300 };

export interface CostLine {
  key: 'scrap' | 'sort' | 'fee' | 'freight' | 'stock_at_risk' | 'line_stop';
  label: string;
  amount: number;
  /** How it was worked out, for people. */
  basis: string;
  /** committed = will be spent; risk = only if things go wrong. */
  kind: 'committed' | 'risk';
}

export interface EscapeCost {
  currency: string;
  lines: CostLine[];
  committed: number;
  atRisk: number;
  /** Rates that are not set, so their costs are not counted. */
  missing: string[];
  /** One sentence for people. */
  headline: string;
}

const HOUR = 3_600_000;
export const money = (x: number, currency = '£') => `${currency}${Math.round(x).toLocaleString('en-GB')}`;

export function escapeCost(args: {
  escape: QEscape;
  part?: QPart;
  customer?: QCustomer;
  analysis?: Pick<EscapeAnalysis, 'exposure' | 'lineStop'> | null;
  rates?: Partial<CostRates>;
}): EscapeCost {
  const r = { ...DEFAULT_RATES, ...args.rates };
  const m = (x: number) => money(x, r.currency);
  const n = (x: number) => Math.round(x).toLocaleString('en-GB');
  const e = args.escape;
  const unit = args.part?.unitCost;
  const csr = args.customer?.csr;
  const lines: CostLine[] = [];
  const missing: string[] = [];

  if (unit === undefined) missing.push(`part cost of ${e.partNo}`);
  if (unit !== undefined && e.defectQty) {
    lines.push({ key: 'scrap', label: 'Rejected parts', amount: e.defectQty * unit, basis: `${n(e.defectQty)} pcs × ${m(unit)}`, kind: 'committed' });
  }
  if (csr?.complaintFee) lines.push({ key: 'fee', label: `${args.customer!.name} complaint fee`, amount: csr.complaintFee, basis: 'from their requirements', kind: 'committed' });

  const ex = args.analysis?.exposure;
  const toSort = ex ? ex.totals.delivered : 0;
  if (toSort > 0) {
    const hours = toSort / r.sortRatePerHour;
    lines.push({ key: 'sort', label: 'Sort at the customer', amount: hours * r.sortCostPerHour, basis: `${n(toSort)} pcs at ${n(r.sortRatePerHour)} pcs/h = ${hours.toFixed(1)} crew-hours × ${m(r.sortCostPerHour)}`, kind: 'committed' });
  }

  const ls = args.analysis?.lineStop;
  if (ls && (ls.state === 'tight' || ls.state === 'miss' || ls.state === 'stopped') && ls.best && ls.best.key !== 'sort' && ls.best.key !== 'clean_shipment') {
    lines.push({ key: 'freight', label: 'Premium freight', amount: r.premiumFreight, basis: `one express run to ${ls.plant} so good parts arrive in time`, kind: ls.state === 'tight' ? 'risk' : 'committed' });
  }
  if (unit !== undefined && ex && ex.totals.warehouse + ex.totals.inTransit > 0) {
    const q = ex.totals.warehouse + ex.totals.inTransit;
    lines.push({ key: 'stock_at_risk', label: 'Suspect stock, if it cannot be released', amount: q * unit, basis: `${n(q)} pcs in our warehouse and in transit × ${m(unit)}`, kind: 'risk' });
  }

  const perMin = csr?.lineStopCostPerMinute;
  if (ls && ls.state !== 'unknown' && ls.state !== 'safe') {
    if (!perMin) missing.push(`${args.customer?.name ?? 'customer'} line-stop charge`);
    else if (ls.state === 'miss' || ls.state === 'stopped') {
      const late = ls.state === 'stopped' && ls.best ? Math.max(0, Date.parse(ls.best.readyAt) - Date.now()) : -(ls.marginMs ?? 0);
      const mins = Math.max(1, Math.round(late / 60_000));
      lines.push({ key: 'line_stop', label: `${args.customer!.name} line-stop charge`, amount: mins * perMin, basis: `${n(mins)} min without good parts × ${m(perMin)}/min`, kind: 'committed' });
    } else {
      lines.push({ key: 'line_stop', label: `${args.customer!.name} line-stop charge, per hour of delay`, amount: 60 * perMin, basis: `if good parts are an hour late: 60 min × ${m(perMin)}/min (only ${Math.round((ls.marginMs ?? 0) / HOUR * 10) / 10} h to spare)`, kind: 'risk' });
    }
  }

  const committed = lines.filter((l) => l.kind === 'committed').reduce((a, l) => a + l.amount, 0);
  const atRisk = lines.filter((l) => l.kind === 'risk').reduce((a, l) => a + l.amount, 0);
  const lineRisk = lines.find((l) => l.key === 'line_stop' && l.kind === 'risk');
  const headline = lineRisk
    ? `This escape costs ${m(committed)} so far. Every hour the good parts are late adds ${m(lineRisk.amount)}.`
    : `This escape costs ${m(committed)} so far${atRisk ? `, with ${m(atRisk)} more at risk` : ''}.`;
  return { currency: r.currency, lines, committed, atRisk, missing, headline };
}

/** Known cost of a past escape (rejected parts and fee only), for trends. */
export function pastEscapeCost(e: QEscape, part?: QPart, customer?: QCustomer): number {
  return (part?.unitCost !== undefined && e.defectQty ? e.defectQty * part.unitCost : 0) + (customer?.csr.complaintFee ?? 0);
}
