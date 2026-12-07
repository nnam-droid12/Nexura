import { describe, expect, it } from 'vitest';
import { analyzeEscape, DEMO_COMPLAINT, demoWorld, escapeCost } from '../src/index.js';

const NOW = '2026-12-02T09:00:00Z';
const W = demoWorld(NOW);

describe('cost of poor quality', () => {
  it('demo: scrap, fee and sort are committed; an hour of line stop is at risk', () => {
    const a = analyzeEscape({ id: 'E', text: DEMO_COMPLAINT.body, reportedAt: W.complaintAt, now: NOW, world: W });
    const c = a.cost!;
    const by = Object.fromEntries(c.lines.map((l) => [l.key, l]));
    expect(by.scrap!.amount).toBeCloseTo(40 * 3.85);
    expect(by.fee!.amount).toBe(750);
    expect(by.sort!.kind).toBe('committed');
    expect(by.line_stop!.kind).toBe('risk');
    expect(by.line_stop!.amount).toBe(60 * 850);
    expect(c.headline).toMatch(/Every hour the good parts are late adds £51,000/);
    expect(c.missing).toEqual([]);
  });
  it('a missed line counts the minutes late', () => {
    const a = analyzeEscape({ id: 'E', text: DEMO_COMPLAINT.body, reportedAt: W.complaintAt, now: NOW, world: { ...W, logistics: { sortCrewHours: 9 } } });
    const l = a.cost!.lines.find((x) => x.key === 'line_stop')!;
    expect(l.kind).toBe('committed');
    expect(l.amount).toBe(180 * 850);
  });
  it('names the rates it does not have', () => {
    const e = { id: 'E', customerId: 'halden', partNo: 'X', lotNos: [], defect: 'crack' as const, defectQty: 5, reportedAt: NOW };
    expect(escapeCost({ escape: e }).missing).toEqual(['part cost of X']);
  });
});
