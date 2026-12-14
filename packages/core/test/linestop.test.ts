import { describe, expect, it } from 'vitest';
import { addRunningHours, analyzeEscape, DEMO_COMPLAINT, demoWorld, lineStopPlan, parseLineSupply } from '../src/index.js';

const NOW = '2026-12-02T09:00:00Z'; // Wednesday
const W = demoWorld(NOW);
const H = 3_600_000;

describe('line supply parser', () => {
  it('reads shifts of stock and daily usage', () => {
    const s = parseLineSupply('That leaves us about one shift of good stock of this bracket, and our line uses 1,200 per day.');
    expect(s.coverHours).toBe(8);
    expect(s.usagePerHour).toBe(50);
  });
  it('reads days, hours and "line will stop in"', () => {
    expect(parseLineSupply('We have 2 days of stock left.').coverHours).toBe(48);
    expect(parseLineSupply('Our stock lasts another 6 hours').coverHours).toBe(6);
    expect(parseLineSupply('the line will stop in half a shift').coverHours).toBe(4);
  });
  it('works out cover from good pieces and usage', () => {
    const s = parseLineSupply('We build 600 seats per shift and have 300 good brackets left.');
    expect(s.usagePerHour).toBe(75);
    expect(s.coverHours).toBe(4);
  });
  it('does not mistake deadlines or defect counts for stock', () => {
    const s = parseLineSupply('We found 40 cracked brackets. Containment within 24 hours. We run 24 hours a day.');
    expect(s.coverHours).toBeUndefined();
    expect(s.usagePerHour).toBeUndefined();
  });
});

describe('running hours', () => {
  it('skips the weekend', () => {
    // Friday 20:00 London + 8 h of running = Monday 04:00
    expect(addRunningHours('2026-12-04T20:00:00Z', 8, W.calendar)).toBe('2026-12-07T04:00:00.000Z');
  });
});

describe('line-stop countdown', () => {
  it('demo: the sort crew makes it with 2 hours to spare; the clean truck is too late', () => {
    const a = analyzeEscape({ id: 'E', text: DEMO_COMPLAINT.body, reportedAt: W.complaintAt, now: NOW, world: W });
    const p = a.lineStop!;
    expect(p.state).toBe('tight');
    expect(p.runoutAt).toBe(new Date(Date.parse(NOW) + 7 * H).toISOString());
    expect(p.best?.key).toBe('sort');
    expect(p.marginMs).toBe(2 * H);
    expect(p.advice.join(' ')).toMatch(/ASN-30430/);
    expect(a.questions).toEqual([]);
  });

  it('miss when the crew is slow', () => {
    const a = analyzeEscape({ id: 'E', text: DEMO_COMPLAINT.body, reportedAt: W.complaintAt, now: NOW, world: { ...W, logistics: { sortCrewHours: 9 } } });
    expect(a.lineStop!.state).toBe('miss');
    expect(a.lineStop!.headline).toMatch(/too late/);
  });

  it('unknown without stock facts; asks only for safety parts or when the customer hinted at a line stop', () => {
    const text = DEMO_COMPLAINT.body.replace(/That leaves.*per day\./, '');
    const a = analyzeEscape({ id: 'E', text, reportedAt: W.complaintAt, now: NOW, world: W });
    expect(a.lineStop!.state).toBe('unknown');
    expect(a.questions).toHaveLength(1); // safety part
    const plain = analyzeEscape({ id: 'E', text: text.replace(/This is a safety-related part\. /, ''), reportedAt: W.complaintAt, now: NOW, world: W });
    expect(plain.questions).toEqual([]);
    const b = analyzeEscape({ id: 'E', text: `${text}\nOur line is down.`, reportedAt: W.complaintAt, now: NOW, world: W });
    expect(b.lineStop!.state).toBe('stopped');
  });

  it('stopped line reports recovery time', () => {
    const e = { id: 'E', customerId: 'halden', plant: 'Sunderland Assembly', partNo: '7741-B', lotNos: ['L2611'], defect: 'crack' as const, reportedAt: NOW };
    const p = lineStopPlan({ escape: e, customerName: 'Halden', supply: { evidence: [] }, lineStopReported: true, exposure: null, lots: W.lots, shipments: W.shipments, stock: W.stock, calendar: W.calendar, now: NOW });
    expect(p.state).toBe('stopped');
    expect(p.advice[0]).toMatch(/line is down/);
  });
});
