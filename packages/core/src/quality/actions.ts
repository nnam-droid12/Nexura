/**
 * Immediate actions for a quality escape, derived only from the exposure, the
 * clocks and the complaint flags. Each action becomes a containment work item.
 */
import type { ClockStatus } from './clocks.js';
import type { Exposure } from './trace.js';
import type { QCustomer, QPart } from './types.js';
import type { Recurrence } from './recurrence.js';

export type ActionKind = 'acknowledge' | 'quarantine' | 'intercept' | 'sort_at_customer' | 'hold_material' | 'line_check' | 'controlled_shipping_prep';

export interface ActionItem {
  kind: ActionKind;
  title: string;
  detail: string;
  /** Stable key so re-running never duplicates work items. */
  key: string;
  qty?: number;
  location?: string;
  dueAt?: string;
}

const n = (x: number) => x.toLocaleString('en-GB');

export function immediateActions(args: {
  exposure: Exposure;
  clocks: ClockStatus[];
  customers: QCustomer[];
  parts: QPart[];
  flags: { lineStop: boolean; safety: boolean; controlledShippingThreat: boolean };
  recurrence?: Recurrence;
  reportingCustomerId?: string;
}): ActionItem[] {
  const { exposure: ex, clocks } = args;
  const containDue = clocks.find((c) => c.key === 'containment')?.dueAt;
  const cname = (id: string) => args.customers.find((c) => c.id === id)?.name ?? id;
  const out: ActionItem[] = [];
  const lots = (xs: string[]) => [...new Set(xs)].join(', ');

  if (args.reportingCustomerId) {
    out.push({
      kind: 'acknowledge', key: `ack:${args.reportingCustomerId}`,
      title: `Acknowledge ${cname(args.reportingCustomerId)} and confirm the containment plan`,
      detail: `Reply on this request with the suspect lots, quantities and the containment steps below. The customer's containment clock is running.`,
      dueAt: containDue,
    });
  }

  for (const s of ex.warehouse) {
    out.push({
      kind: 'quarantine', key: `quarantine:${s.location}:${s.lotNo}`, qty: s.qty, location: s.location,
      title: `Quarantine ${n(s.qty)} pcs of lot ${s.lotNo} at ${s.location}`,
      detail: `Move to the hold area, tag as suspect, block the lot for picking.`,
      dueAt: containDue,
    });
  }

  // One truck can carry several suspect lots: one task per shipment, naming them all.
  for (const asn of new Set(ex.inTransit.map((x) => x.asn))) {
    const on = ex.inTransit.filter((x) => x.asn === asn);
    const s = on[0]!;
    const qty = on.reduce((a, x) => a + x.qty, 0);
    const lotNos = [...new Set(on.map((x) => x.lotNo))];
    out.push({
      kind: 'intercept', key: `intercept:${asn}`, qty, location: `${cname(s.customerId)} ${s.plant}`,
      title: `Intercept shipment ${asn}: ${n(qty)} pcs of lot${lotNos.length > 1 ? 's' : ''} ${lotNos.join(', ')} in transit to ${cname(s.customerId)} ${s.plant}`,
      detail: `Contact the carrier to hold or return${s.eta ? `; ETA ${s.eta.slice(0, 16).replace('T', ' ')}` : ''}. If it cannot be stopped, add it to the sort at the plant.`,
      dueAt: containDue,
    });
  }

  for (const p of ex.byPlant) {
    out.push({
      kind: 'sort_at_customer', key: `sort:${p.customerId}:${p.plant}`, qty: p.qty, location: `${cname(p.customerId)} ${p.plant}`,
      title: `Sort ${n(p.qty)} delivered pcs at ${cname(p.customerId)} ${p.plant}`,
      detail: `Lots ${lots(p.lotNos)} (shipments ${p.asns.join(', ')}). Arrange a third-party sort and report inspected / rejected counts.`,
      dueAt: containDue,
    });
  }

  const materials = [...new Set(ex.suspects.flatMap((s) => s.viaMaterial ?? []))];
  for (const m of materials) {
    out.push({
      kind: 'hold_material', key: `material:${m}`,
      title: `Hold remaining raw material ${m}`,
      detail: `Lots from this material are suspect across parts (${lots(ex.suspects.filter((s) => s.viaMaterial?.includes(m)).map((s) => `${s.lot.partNo}/${s.lot.lotNo}`))}). Request the mill certificate and test a sample.`,
      dueAt: containDue,
    });
  }

  const lines = [...new Set(ex.suspects.filter((s) => s.reasons.includes('reported')).map((s) => `${s.lot.line}${s.lot.tool ? ` / ${s.lot.tool}` : ''}`))];
  for (const l of lines) {
    out.push({
      kind: 'line_check', key: `line:${l}`,
      title: `Verify ${l} before the next run`,
      detail: `Inspect the tool, confirm the current production is good (first-off and 100% check of the next 200 pcs) to establish a clean point.`,
      dueAt: containDue,
    });
  }

  if (args.flags.controlledShippingThreat || args.flags.lineStop || (args.recurrence?.afterClosure.length ?? 0) > 0) {
    const why = [
      args.flags.controlledShippingThreat && 'the customer mentioned controlled shipping',
      args.flags.lineStop && 'the customer reports a line stop',
      (args.recurrence?.afterClosure.length ?? 0) > 0 && 'this defect came back after a closed 8D',
    ].filter(Boolean).join(', ');
    out.push({
      kind: 'controlled_shipping_prep', key: 'cs-prep',
      title: 'Prepare for controlled shipping (CS1)',
      detail: `Escalation risk: ${why}. Set up a 100% inspection station with a reaction plan before the customer imposes one.`,
      dueAt: containDue,
    });
  }

  if (args.flags.safety) {
    const safetyParts = args.parts.filter((p) => p.safety && ex.partNos.includes(p.partNo)).map((p) => p.partNo);
    out.unshift({
      kind: 'acknowledge', key: 'safety-escalation',
      title: 'Safety-related: escalate to the plant quality manager now',
      detail: `The complaint mentions a safety or special characteristic${safetyParts.length ? ` (parts ${safetyParts.join(', ')})` : ''}. Follow the safety escalation procedure.`,
      dueAt: containDue,
    });
  }

  return out;
}
