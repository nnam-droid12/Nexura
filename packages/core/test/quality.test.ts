import { describe, expect, it } from 'vitest';
import {
  addWorkingDays,
  adfPlain,
  analyzeEscape,
  band,
  closureGate,
  clockStatus,
  DEMO_COMPLAINT,
  demoWorld,
  detectDefects,
  endOfDay,
  escapeBriefNote,
  escapeClocks,
  exposure,
  fmtInstant,
  parseComplaint,
  parseSortCsv,
  ppm,
  recurrence,
  releaseGate,
  scorecardImpact,
  suspectLots,
  zonedInstant,
  draftProblemStatement,
} from '../src/index.js';

const NOW = '2026-12-02T09:00:00Z'; // Wednesday
const W = demoWorld(NOW);
const CAT = { parts: W.parts, lots: W.lots, customers: W.customers };

describe('calendar', () => {
  const cal = W.calendar;
  it('counts working days, skipping weekends', () => {
    expect(addWorkingDays('2026-12-02', 10, cal)).toBe('2026-12-16');
  });
  it('skips England & Wales bank holidays over Christmas', () => {
    // Fri 18 Dec + 10 working days: 25 Dec, 28 Dec (substitute Boxing Day) and 1 Jan are not counted
    expect(addWorkingDays('2026-12-18', 10, cal)).toBe('2027-01-06');
  });
  it('resolves local wall time to an instant across DST', () => {
    expect(zonedInstant('2027-07-01', 9, 0, 0, 'Europe/London')).toBe('2027-07-01T08:00:00.000Z');
    expect(zonedInstant('2027-01-15', 9, 0, 0, 'Europe/London')).toBe('2027-01-15T09:00:00.000Z');
    expect(endOfDay('2026-12-16', 'America/Detroit')).toBe('2026-12-17T04:59:59.000Z');
  });
});

describe('defects', () => {
  it('classifies plain-language complaints', () => {
    expect(detectDefects('40 cracked brackets at the bend')[0]!.code).toBe('crack');
    expect(detectDefects('the bolt won\'t fit the hole')[0]!.code).toBe('dimensional');
    expect(detectDefects('parts are missing the weld nut').map((d) => d.code)).toEqual(['missing_feature']);
    expect(detectDefects('weld nut came off during torque').map((d) => d.code)).toEqual(['weld']);
    expect(detectDefects('rusty and oily parts').map((d) => d.code)).toEqual(['corrosion', 'contamination']);
    expect(detectDefects('LH and RH mixed parts in one box')[0]!.code).toBe('mixed_parts');
    expect(detectDefects('please call me')).toEqual([]);
  });
});

describe('complaint parser', () => {
  it('reads the demo complaint: customer part number, lot, quantity, defect, flags, plant', () => {
    const r = parseComplaint(DEMO_COMPLAINT.body, CAT, { reporterEmail: 'quality.demo@gmail.com' });
    expect(r.partNos).toEqual(['7741-B']);
    expect(r.partVia['7741-B']).toBe('customer_pn');
    expect(r.lotNos).toEqual(['L2611']);
    expect(r.defectQty).toBe(40);
    expect(r.defects[0]).toBe('crack');
    expect(r.safety).toBe(true);
    expect(r.controlledShippingThreat).toBe(true);
    expect(r.lineStop).toBe(false);
    expect(r.customerId).toBe('halden');
    expect(r.customerVia).toBe('customer_pn');
    expect(r.plant).toBe('Sunderland Assembly');
    expect(r.missing).toEqual([]);
  });
  it('does not read "24 hours" or a lot number as the defect quantity', () => {
    const r = parseComplaint('Lot L2611: containment within 24 hours please, parts cracked', CAT);
    expect(r.defectQty).toBeUndefined();
    expect(r.missing).toContain('quantity');
  });
  it('matches references written with spaces or lowercase, and flags unknown lots', () => {
    const r = parseComplaint('Found 1,200 pcs of 7741 b with burrs, batch no. L9999 and lot l2612. Our line is down.', CAT, { reporterEmail: 'sqe@haldenmotor.example' });
    expect(r.partNos).toEqual(['7741-B']);
    expect(r.lotNos).toEqual(['L2612']);
    expect(r.unknownLots).toEqual(['L9999']);
    expect(r.defectQty).toBe(1200);
    expect(r.lineStop).toBe(true);
    expect(r.customerVia).toBe('email_domain');
  });
  it('lists what is missing when the email is vague', () => {
    const r = parseComplaint('We have a problem with some of your parts, please call.', CAT);
    expect(r.missing).toEqual(['part', 'lot', 'quantity', 'defect', 'customer']);
  });
});

describe('traceability', () => {
  const suspects = suspectLots(['L2611'], W.lots);
  it('finds suspect lots by same material (across parts) and same line/tool window, with reasons', () => {
    expect(suspects.map((s) => s.lot.lotNo)).toEqual(['L2610', 'L2611', 'L2612', 'L2614']);
    const by = Object.fromEntries(suspects.map((s) => [s.lot.lotNo, s]));
    expect(by.L2611!.reasons).toEqual(['reported']);
    expect(by.L2614!.reasons).toEqual(['same_material']);
    expect(by.L2614!.viaMaterial).toEqual(['C-88213']);
    expect(by.L2610!.reasons.sort()).toEqual(['same_line_window', 'same_material']);
  });
  it('excludes lots just outside the window and scrapped lots', () => {
    expect(suspects.some((s) => s.lot.lotNo === 'L2608')).toBe(false); // 50 h earlier
    const lots = W.lots.map((l) => (l.lotNo === 'L2612' ? { ...l, status: 'scrapped' as const } : l));
    expect(suspectLots(['L2611'], lots).map((s) => s.lot.lotNo)).not.toContain('L2612');
  });
  it('locates every suspect piece: warehouse, in transit, delivered by plant', () => {
    const x = exposure(suspects, W.shipments, W.stock);
    expect(x.totals).toEqual({ produced: 17400, warehouse: 1200, inTransit: 6000, delivered: 10200, atRisk: 17400 });
    expect(x.inTransit.map((s) => s.asn)).toEqual(['ASN-30425', 'ASN-30426']);
    expect(x.byPlant).toEqual([
      { customerId: 'halden', plant: 'Sunderland Assembly', qty: 7200, asns: ['ASN-30411', 'ASN-30418'], lotNos: ['L2610', 'L2611'] },
      { customerId: 'halden', plant: 'Swindon Assembly', qty: 3000, asns: ['ASN-30420'], lotNos: ['L2614'] },
    ]);
    expect(x.partNos.sort()).toEqual(['7741-B', '7742-B']);
  });
});

describe('customer clocks', () => {
  const halden = W.customers.find((c) => c.id === 'halden')!;
  it('derives containment, interim and final deadlines from the CSR', () => {
    const c = escapeClocks({ reportedAt: '2026-12-02T08:00:00Z' }, halden.csr, W.calendar, NOW);
    expect(c.map((x) => [x.key, x.dueAt, x.state])).toEqual([
      ['containment', '2026-12-03T08:00:00.000Z', 'open'],
      ['interim', '2026-12-16T23:59:59.000Z', 'open'],
      ['final', '2027-01-31T23:59:59.000Z', 'open'],
    ]);
  });
  it('goes due-soon in the last quarter, overdue after, and met when done', () => {
    const m = { key: 'containment' as const, label: 'Containment confirmed', discipline: 'D3', rule: '24 hours', startAt: '2026-12-02T08:00:00Z', dueAt: '2026-12-03T08:00:00Z' };
    expect(clockStatus(m, '2026-12-03T03:00:00Z').state).toBe('due_soon');
    expect(clockStatus(m, '2026-12-03T09:00:00Z').state).toBe('overdue');
    expect(clockStatus({ ...m, doneAt: '2026-12-02T20:00:00Z' }, '2026-12-05T00:00:00Z').state).toBe('met');
    expect(clockStatus({ ...m, doneAt: '2026-12-03T10:00:00Z' }, '2026-12-05T00:00:00Z').state).toBe('met_late');
  });
});

describe('scorecard', () => {
  it('computes PPM and bands', () => {
    expect(ppm(42, 877_800)).toBe(47.8);
    expect(band(47.8, { ppmGreenMax: 50, ppmYellowMax: 150 })).toBe('green');
    expect(band(151, { ppmGreenMax: 50, ppmYellowMax: 150 })).toBe('red');
    expect(ppm(5, 0)).toBe(0);
  });
  it('shows this escape moving Halden from green to yellow', () => {
    const halden = W.customers.find((c) => c.id === 'halden')!;
    const s = scorecardImpact({ customerId: 'halden', csr: halden.csr, shipments: W.shipments, escapes: W.escapes, current: { id: 'new', defectQty: 40 }, now: NOW });
    expect(s).toMatchObject({ shipped: 877_800, rejectsBefore: 42, ppmBefore: 47.8, bandBefore: 'green', rejectsAfter: 82, ppmAfter: 93.4, bandAfter: 'yellow', rejectsToNextBand: 50 });
  });
});

describe('recurrence', () => {
  it('flags the same defect after a closed 8D as an ineffective corrective action', () => {
    const r = recurrence({ partNo: '7741-B', defect: 'crack', line: 'Press Line 3', reportedAt: NOW }, W.escapes);
    expect(r.samePartDefect.map((e) => e.id)).toEqual(['8D-2026-031']);
    expect(r.afterClosure.map((e) => e.id)).toEqual(['8D-2026-031']);
    expect(r.sameLine.map((e) => e.id)).toEqual(['8D-2026-031']);
  });
});

describe('8D gates', () => {
  it('lists everything missing before an 8D may close', () => {
    const g = closureGate({ d1Team: ['a'], d2Problem: 'x', d3Containment: { verifiedAt: NOW }, d4RootCause: { occurrence: 'worn punch', escape: 'no crack check', verified: true }, d5Actions: 'replace punch', d6Implemented: { at: NOW } });
    expect(g.ok).toBe(false);
    expect(g.missing).toEqual(['D6: effectiveness verified with evidence', 'D7: PFMEA updated', 'D7: control plan updated']);
    expect(closureGate({ d1Team: ['a'], d2Problem: 'x', d3Containment: { verifiedAt: NOW }, d4RootCause: { occurrence: 'o', escape: 'e', verified: true }, d5Actions: 'a', d6Implemented: { at: NOW, verifiedEffective: true }, d7Prevent: { pfmeaUpdated: true, controlPlanUpdated: true } }).ok).toBe(true);
  });
  it('blocks releasing a held lot until every piece is sorted', () => {
    const sorts = parseSortCsv('location,inspected,rejected,lots\nKelbrook FG Warehouse,1000,3,L2612\n', NOW);
    expect(sorts).toEqual([{ location: 'Kelbrook FG Warehouse', inspected: 1000, rejected: 3, at: NOW, lotNos: ['L2612'] }]);
    expect(releaseGate({ lotNo: 'L2612', qtyOnHand: 1200 }, sorts)).toEqual({ ok: false, missing: ['Only 1000 of 1200 pcs of lot L2612 have been sorted'] });
    expect(releaseGate({ lotNo: 'L2612', qtyOnHand: 1000 }, sorts).ok).toBe(true);
    expect(releaseGate({ lotNo: 'L2614', qtyOnHand: 10 }, sorts).missing[0]).toMatch(/No sort result/);
  });
});

describe('end to end: the demo complaint', () => {
  const a = analyzeEscape({ id: 'ESC-1', text: DEMO_COMPLAINT.body, reporterEmail: 'quality.demo@gmail.com', reportedAt: W.complaintAt, now: NOW, world: W, issueKey: 'KQ-1' });
  it('builds the escape, scope, clocks, scorecard, recurrence and actions', () => {
    expect(a.escape).toMatchObject({ customerId: 'halden', partNo: '7741-B', lotNos: ['L2611'], defect: 'crack', defectQty: 40, plant: 'Sunderland Assembly', line: 'Press Line 3' });
    expect(a.exposure!.totals.atRisk).toBe(17400);
    expect(a.clocks[0]!.dueAt).toBe('2026-12-03T08:00:00.000Z');
    expect(a.scorecard!.bandAfter).toBe('yellow');
    expect(a.recurrence!.afterClosure).toHaveLength(1);
    expect(a.actions.map((x) => x.kind)).toEqual(['acknowledge', 'acknowledge', 'quarantine', 'intercept', 'intercept', 'sort_at_customer', 'sort_at_customer', 'hold_material', 'line_check', 'controlled_shipping_prep']);
    expect(a.actions[0]!.title).toMatch(/Safety-related/);
    expect(new Set(a.actions.map((x) => x.key)).size).toBe(a.actions.length);
    expect(a.questions).toEqual([]);
  });
  it('writes a brief that a quality engineer can act on', () => {
    const text = adfPlain(escapeBriefNote(a, W, { site: 'https://x.atlassian.net' }));
    expect(text).toContain('Quality escape brief • by Nexura');
    expect(text).toContain('Halden Motor Works · Sunderland Assembly · 7741-B Rear seat bracket RH (their HM-55102-A) · Crack / fracture · 40 pcs reported · lot L2611');
    expect(text).toContain('Safety-related part · Controlled-shipping threat · Repeat after a closed 8D');
    expect(text).toContain('4 suspect lots, 17,400 pcs at risk: 1,200 in our warehouse · 6,000 in transit (2 shipments) · 10,200 delivered to 2 customer plants.');
    expect(text).toContain('L2614 7742-B · 3,000 pcs');
    expect(text).toContain('same raw material C-88213');
    expect(text).toContain('Containment confirmed (D3) — due Thu 3 Dec, 08:00: 23 h 0 min left');
    expect(text).toContain('PPM over 90 days goes from 47.8 to 93.4 — green → yellow');
    expect(text).toContain('the corrective action did not hold');
    expect(text).toContain('Quarantine 1,200 pcs of lot L2612 at Kelbrook FG Warehouse');
    expect(JSON.stringify(escapeBriefNote(a, W))).toContain('"panelType":"error"');
  });
  it('drafts a D2 problem statement from facts only', () => {
    const d2 = draftProblemStatement({ escape: a.escape!, part: W.parts[0], customer: W.customers[0], exposure: a.exposure!, defectEvidence: a.parsed.defectEvidence });
    expect(d2).toContain('What: Crack / fracture on Rear seat bracket RH 7741-B (customer wording: "cracked").');
    expect(d2).toContain('17,400 suspect pcs across 4 lots');
  });
  it('asks for missing facts instead of guessing', () => {
    const v = analyzeEscape({ id: 'ESC-2', text: 'Your parts are bad again, call me', reportedAt: NOW, now: NOW, world: W });
    expect(v.escape).toBeNull();
    expect(v.questions).toHaveLength(5);
    expect(adfPlain(escapeBriefNote(v, W))).toContain('Possible quality complaint');
  });
  it('formats times in the plant timezone', () => {
    expect(fmtInstant('2027-07-01T08:00:00Z', 'Europe/London')).toBe('Thu 1 Jul, 09:00');
  });
});

describe('label barcodes', () => {
  const GS = '\u001d', RS = '\u001e', EOT = '\u0004';
  it('reads an ISO/IEC 15434 2D label envelope', async () => {
    const { parseLabel } = await import('../src/index.js');
    const f = parseLabel([`[)>${RS}06${GS}PHM-55102-A${GS}Q240${GS}1TL2611${GS}V40217${GS}S000771234${RS}${EOT}`], { lots: W.lots.map((l) => l.lotNo) });
    expect(f).toMatchObject({ partNo: 'HM-55102-A', qty: 240, lotNo: 'L2611', supplier: '40217', serial: '000771234' });
  });
  it('reads linear barcodes, including a bare lot number', async () => {
    const { parseLabel } = await import('../src/index.js');
    const f = parseLabel(['PHM-55102-A', 'Q240', 'L2612'], { lots: W.lots.map((l) => l.lotNo) });
    expect(f).toMatchObject({ partNo: 'HM-55102-A', qty: 240, lotNo: 'L2612' });
  });
  it('fills a missing lot from the label and flags a disagreement', () => {
    const text = 'We found 40 cracked brackets on part HM-55102-A at Sunderland Assembly. Photos attached.';
    const a = analyzeEscape({ id: 'E', text, reportedAt: NOW, now: NOW, world: W, labels: [{ file: 'IMG_2041.jpg', facts: { lotNo: 'L2611', partNo: 'HM-55102-A', raw: [] } }] });
    expect(a.escape!.lotNos).toEqual(['L2611']);
    expect(a.exposure!.totals.atRisk).toBe(17400);
    expect(a.questions.join(' ')).not.toMatch(/lot/);
    expect(adfPlain(escapeBriefNote(a, W))).toContain('IMG_2041.jpg: part HM-55102-A · lot L2611');
    const b = analyzeEscape({ id: 'E', text: DEMO_COMPLAINT.body, reportedAt: NOW, now: NOW, world: W, labels: [{ file: 'IMG_2042.jpg', facts: { lotNo: 'L2612', raw: [] } }] });
    expect(b.labelCheck.mismatches[0]).toBe('The email says lot L2611, but the label in IMG_2042.jpg says lot L2612.');
    expect(adfPlain(escapeBriefNote(b, W))).toContain('Label and email disagree');
  });
});
