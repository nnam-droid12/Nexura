/**
 * Customer scorecard: PPM = rejected parts ÷ shipped parts × 1,000,000 over a rolling window,
 * against the customer's green / yellow / red bands.
 */
import type { Csr, QEscape, QShipment } from './types.js';

export type Band = 'green' | 'yellow' | 'red';

export function ppm(rejects: number, shipped: number): number {
  if (shipped <= 0) return 0;
  return Math.round((rejects / shipped) * 1_000_000 * 10) / 10;
}

export function band(value: number, csr: Pick<Csr, 'ppmGreenMax' | 'ppmYellowMax'>): Band {
  if (value <= csr.ppmGreenMax) return 'green';
  if (value <= csr.ppmYellowMax) return 'yellow';
  return 'red';
}

export interface ScorecardImpact {
  customerId: string;
  windowDays: number;
  shipped: number;
  rejectsBefore: number;
  ppmBefore: number;
  bandBefore: Band;
  rejectsAfter: number;
  ppmAfter: number;
  bandAfter: Band;
  /** Further rejects (after this escape) that would push the customer into the next worse band; null when already red. */
  rejectsToNextBand: number | null;
}

/**
 * Before = escapes already counted in the window (excluding `current`); after = plus `current`'s quantity.
 * Shipped volume = parts shipped to the customer in the window.
 */
export function scorecardImpact(args: {
  customerId: string;
  csr: Csr;
  shipments: QShipment[];
  escapes: QEscape[];
  current?: Pick<QEscape, 'id' | 'defectQty'>;
  now: string | Date;
}): ScorecardImpact {
  const { customerId, csr, now } = args;
  const nowMs = typeof now === 'string' ? Date.parse(now) : now.getTime();
  const from = nowMs - csr.ppmWindowDays * 86_400_000;
  const inWindow = (iso: string) => { const t = Date.parse(iso); return t >= from && t <= nowMs; };
  const shipped = args.shipments.filter((s) => s.customerId === customerId && inWindow(s.shippedAt)).reduce((a, s) => a + s.qty, 0);
  const rejectsBefore = args.escapes
    .filter((e) => e.customerId === customerId && e.id !== args.current?.id && inWindow(e.reportedAt))
    .reduce((a, e) => a + (e.defectQty ?? 0), 0);
  const rejectsAfter = rejectsBefore + (args.current?.defectQty ?? 0);
  const ppmBefore = ppm(rejectsBefore, shipped);
  const ppmAfter = ppm(rejectsAfter, shipped);
  const bandAfter = band(ppmAfter, csr);
  let rejectsToNextBand: number | null = null;
  if (bandAfter !== 'red' && shipped > 0) {
    const limit = bandAfter === 'green' ? csr.ppmGreenMax : csr.ppmYellowMax;
    // smallest extra r with (rejectsAfter + r) / shipped * 1e6 > limit
    rejectsToNextBand = Math.max(1, Math.floor((limit * shipped) / 1_000_000) - rejectsAfter + 1);
  }
  return { customerId, windowDays: csr.ppmWindowDays, shipped, rejectsBefore, ppmBefore, bandBefore: band(ppmBefore, csr), rejectsAfter, ppmAfter, bandAfter, rejectsToNextBand };
}
