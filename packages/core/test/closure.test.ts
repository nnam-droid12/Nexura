import { describe, expect, it } from 'vitest';
import { closureLetter, demoWorld, type EightD } from '../src/index.js';

const W = demoWorld('2026-12-02T09:00:00Z');
const part = W.parts.find((p) => p.partNo === '7741-B');
const customer = W.customers.find((c) => c.id === 'halden');
const escape = { partNo: '7741-B', lotNos: ['L2611'], defect: 'crack' as const, customerId: 'halden', reportedAt: '2026-12-02T08:00:00Z' };
const full: EightD = {
  d1Team: ['A. Quality', 'B. Production'],
  d2Problem: '40 cracked brackets',
  d3Containment: { verifiedAt: '2026-12-03T10:00:00Z' },
  d4RootCause: { occurrence: 'Coil C-88213 was below the minimum elongation.', escape: 'Incoming inspection did not test elongation.', verified: true },
  d5Actions: 'Elongation test on every coil before release.',
  d6Implemented: { at: '2026-12-10T09:00:00Z', evidence: 'three clean lots since', verifiedEffective: true },
  d7Prevent: { pfmeaUpdated: true, controlPlanUpdated: true },
};
const sorts = [{ location: 'Sunderland Assembly', inspected: 7200, rejected: 52, at: '2026-12-03T09:00:00Z' }];

describe('8D closure letter', () => {
  it('summarises the closed 8D for the customer, from recorded facts only', () => {
    const r = closureLetter({ escape, part, customer, eightD: full, sorts, supplier: 'Kelbrook Pressings Ltd', complaintKey: 'KCQ-21', timeZone: W.calendar.timeZone });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.text).toMatch(/your HM-55102-A/);
    expect(r.text).toMatch(/7,200 pcs inspected, 52 rejected \(0.72%\)/);
    expect(r.text).toMatch(/Why it happened: Coil C-88213/);
    expect(r.text).toMatch(/three clean lots since/);
    expect(r.text).toMatch(/Kelbrook Pressings Ltd/);
  });
  it('is not written while the 8D is incomplete', () => {
    const r = closureLetter({ escape, part, customer, eightD: { ...full, d5Actions: '' }, sorts, supplier: 'K', timeZone: W.calendar.timeZone });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.missing.join()).toMatch(/D5/);
  });
});
