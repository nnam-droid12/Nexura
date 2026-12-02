/**
 * Containment scope: which lots are suspect and where their parts are now.
 *
 * A lot is suspect when it is
 *  - reported by the customer,
 *  - made from the same raw-material lot (coil / heat) as a reported lot, on ANY part
 *    (a bad coil does not care which die it went through), or
 *  - the same part on the same line (and tool, when known) produced within
 *    ±windowHours of a reported lot — until a clean point is proven.
 * Scrapped lots are never suspect. Every reason is kept so the brief can explain itself.
 */
import type { QLot, QShipment, QStock } from './types.js';

export type SuspectReason = 'reported' | 'same_material' | 'same_line_window';

export interface SuspectPolicy {
  /** Hours either side of a reported lot's production on the same line/tool. */
  windowHours: number;
  /** Include lots sharing a raw-material lot. */
  includeMaterial: boolean;
}

export const DEFAULT_SUSPECT_POLICY: SuspectPolicy = { windowHours: 48, includeMaterial: true };

export interface SuspectLot {
  lot: QLot;
  reasons: SuspectReason[];
  /** The shared material lots, when the reason includes same_material. */
  viaMaterial?: string[];
}

const HOUR = 3_600_000;

export function suspectLots(reportedLotNos: string[], lots: QLot[], policy: SuspectPolicy = DEFAULT_SUSPECT_POLICY): SuspectLot[] {
  const byNo = new Map(lots.map((l) => [l.lotNo, l]));
  const reported = reportedLotNos.map((n) => byNo.get(n)).filter((l): l is QLot => !!l);
  const out = new Map<string, SuspectLot>();
  const add = (lot: QLot, reason: SuspectReason, via?: string[]) => {
    if (lot.status === 'scrapped') return;
    const cur = out.get(lot.lotNo) ?? { lot, reasons: [] };
    if (!cur.reasons.includes(reason)) cur.reasons.push(reason);
    if (via?.length) cur.viaMaterial = [...new Set([...(cur.viaMaterial ?? []), ...via])];
    out.set(lot.lotNo, cur);
  };

  for (const r of reported) add(r, 'reported');

  if (policy.includeMaterial) {
    for (const r of reported) {
      const mats = new Set(r.materialLots ?? []);
      if (!mats.size) continue;
      for (const l of lots) {
        if (l.lotNo === r.lotNo) continue;
        const shared = (l.materialLots ?? []).filter((m) => mats.has(m));
        if (shared.length) add(l, 'same_material', shared);
      }
    }
  }

  for (const r of reported) {
    const t0 = Date.parse(r.producedAt);
    for (const l of lots) {
      if (l.lotNo === r.lotNo || l.partNo !== r.partNo || l.line !== r.line) continue;
      if (r.tool && l.tool && r.tool !== l.tool) continue;
      if (Math.abs(Date.parse(l.producedAt) - t0) <= policy.windowHours * HOUR) add(l, 'same_line_window');
    }
  }

  return [...out.values()].sort((a, b) => a.lot.producedAt.localeCompare(b.lot.producedAt) || a.lot.lotNo.localeCompare(b.lot.lotNo));
}

export interface PlantExposure { customerId: string; plant: string; qty: number; asns: string[]; lotNos: string[] }

export interface Exposure {
  suspects: SuspectLot[];
  /** Finished goods still on our side, per location. */
  warehouse: QStock[];
  inTransit: QShipment[];
  delivered: QShipment[];
  /** Delivered parts per customer plant (where a sort is needed). */
  byPlant: PlantExposure[];
  totals: { produced: number; warehouse: number; inTransit: number; delivered: number; atRisk: number };
  customerIds: string[];
  partNos: string[];
}

export function exposure(suspects: SuspectLot[], shipments: QShipment[], stock: QStock[]): Exposure {
  const lotSet = new Set(suspects.map((s) => s.lot.lotNo));
  const warehouse = stock.filter((s) => lotSet.has(s.lotNo) && s.qty > 0);
  const ships = shipments.filter((s) => lotSet.has(s.lotNo));
  const inTransit = ships.filter((s) => s.status === 'in_transit');
  const delivered = ships.filter((s) => s.status === 'delivered');

  const plants = new Map<string, PlantExposure>();
  for (const s of delivered) {
    const k = `${s.customerId}|${s.plant}`;
    const cur = plants.get(k) ?? { customerId: s.customerId, plant: s.plant, qty: 0, asns: [], lotNos: [] };
    cur.qty += s.qty;
    if (!cur.asns.includes(s.asn)) cur.asns.push(s.asn);
    if (!cur.lotNos.includes(s.lotNo)) cur.lotNos.push(s.lotNo);
    plants.set(k, cur);
  }

  const sum = (xs: { qty: number }[]) => xs.reduce((a, x) => a + x.qty, 0);
  const totals = {
    produced: suspects.reduce((a, s) => a + s.lot.qty, 0),
    warehouse: sum(warehouse),
    inTransit: sum(inTransit),
    delivered: sum(delivered),
    atRisk: 0,
  };
  totals.atRisk = totals.warehouse + totals.inTransit + totals.delivered;

  return {
    suspects, warehouse, inTransit, delivered,
    byPlant: [...plants.values()].sort((a, b) => b.qty - a.qty),
    totals,
    customerIds: [...new Set(ships.map((s) => s.customerId))],
    partNos: [...new Set(suspects.map((s) => s.lot.partNo))],
  };
}
