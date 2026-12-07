/**
 * Kelbrook Pressings Ltd — a fictional Tier-2 metal-stamping supplier — and its customers
 * Halden Motor Works and Arkvale Trucks (both fictional). Dates are relative to `now`,
 * so the demo always looks current. Used by the in-app demo loader and the tests.
 *
 * The story: Halden's Sunderland plant finds 40 cracked rear seat brackets (their part
 * HM-55102-A = our 7741-B) from lot L2611. Coil C-88213 also fed lot L2614 of the LH bracket
 * 7742-B. The same crack was "fixed" by an 8D closed 41 days ago.
 */
import type { QCustomer, QEscape, QLot, QPart, QShipment, QStock, WorkCalendar } from './types.js';
import type { QualityWorld } from './analyze.js';

export const DEMO_SUPPLIER = 'Kelbrook Pressings Ltd';

export const DEMO_COMPLAINT = {
  subject: 'URGENT: cracked rear seat brackets HM-55102-A, Sunderland Assembly',
  body: [
    'Hello Kelbrook quality team,',
    '',
    'This morning at Sunderland Assembly our operators found 40 cracked brackets on part HM-55102-A during seat installation. The label on the affected boxes shows lot L2611.',
    'The cracks are at the bend radius next to the mounting hole. Photos attached.',
    'We have quarantined the boxes. That leaves us about one shift of good stock of this bracket, and our line uses 1,200 per day.',
    '',
    'This is a safety-related part. We need containment confirmed within 24 hours, otherwise we will move you to controlled shipping.',
    '',
    'Regards,',
    'Supplier Quality, Halden Motor Works',
  ].join('\n'),
};

const H = 3_600_000;
const D = 24 * H;
const iso = (ms: number) => new Date(ms).toISOString();

export function demoWorld(now: string | Date = new Date()): QualityWorld & { complaintAt: string } {
  const t = typeof now === 'string' ? Date.parse(now) : now.getTime();
  const at = (days: number, hours = 0) => iso(t + days * D + hours * H);

  const parts: QPart[] = [
    { partNo: '7741-B', name: 'Rear seat bracket RH', customerPartNos: { halden: 'HM-55102-A' }, line: 'Press Line 3', tool: 'PD-7741', safety: true, unitCost: 3.85 },
    { partNo: '7742-B', name: 'Rear seat bracket LH', customerPartNos: { halden: 'HM-55103-A' }, line: 'Press Line 3', tool: 'PD-7742', safety: true, unitCost: 3.85 },
    { partNo: '3108-A', name: 'Exhaust hanger', customerPartNos: { halden: 'HM-40877' }, line: 'Press Line 2', tool: 'PD-3108', unitCost: 1.6 },
    { partNo: '5520-C', name: 'Battery tray support', customerPartNos: { arkvale: 'AT-8830-02' }, line: 'Press Line 1', tool: 'PD-5520', unitCost: 6.4 },
  ];

  const lots: QLot[] = [
    { lotNo: 'L2608', partNo: '7741-B', line: 'Press Line 3', tool: 'PD-7741', producedAt: at(-8, -4), qty: 4800, materialLots: ['C-88207'], status: 'released' },
    { lotNo: 'L2610', partNo: '7741-B', line: 'Press Line 3', tool: 'PD-7741', producedAt: at(-6, -10), qty: 4800, materialLots: ['C-88207', 'C-88213'], status: 'released' },
    { lotNo: 'L2611', partNo: '7741-B', line: 'Press Line 3', tool: 'PD-7741', producedAt: at(-6, -2), qty: 4800, materialLots: ['C-88213'], status: 'released' },
    { lotNo: 'L2612', partNo: '7741-B', line: 'Press Line 3', tool: 'PD-7741', producedAt: at(-5, -10), qty: 4800, materialLots: ['C-88213'], status: 'released' },
    { lotNo: 'L2614', partNo: '7742-B', line: 'Press Line 3', tool: 'PD-7742', producedAt: at(-5, -2), qty: 3000, materialLots: ['C-88213'], status: 'released' },
    { lotNo: 'L2615', partNo: '7741-B', line: 'Press Line 3', tool: 'PD-7741', producedAt: at(-2, -6), qty: 4800, materialLots: ['C-88221'], status: 'released' },
    { lotNo: 'L1902', partNo: '3108-A', line: 'Press Line 2', tool: 'PD-3108', producedAt: at(-6, -4), qty: 12000, materialLots: ['C-88190'], status: 'released' },
    { lotNo: 'L1777', partNo: '5520-C', line: 'Press Line 1', tool: 'PD-5520', producedAt: at(-4), qty: 2000, materialLots: ['C-88199'], status: 'released' },
  ];

  const shipments: QShipment[] = [
    // the suspect population
    { asn: 'ASN-30411', lotNo: 'L2610', qty: 4800, customerId: 'halden', plant: 'Sunderland Assembly', shippedAt: at(-5), status: 'delivered' },
    { asn: 'ASN-30418', lotNo: 'L2611', qty: 2400, customerId: 'halden', plant: 'Sunderland Assembly', shippedAt: at(-4), status: 'delivered' },
    { asn: 'ASN-30420', lotNo: 'L2614', qty: 3000, customerId: 'halden', plant: 'Swindon Assembly', shippedAt: at(-3), status: 'delivered' },
    { asn: 'ASN-30425', lotNo: 'L2611', qty: 2400, customerId: 'halden', plant: 'Sunderland Assembly', shippedAt: at(-1), status: 'in_transit', eta: at(0, 6) },
    { asn: 'ASN-30426', lotNo: 'L2612', qty: 3600, customerId: 'halden', plant: 'Swindon Assembly', shippedAt: at(0, -8), status: 'in_transit', eta: at(0, 10) },
    // not suspect
    { asn: 'ASN-30402', lotNo: 'L2608', qty: 4800, customerId: 'halden', plant: 'Sunderland Assembly', shippedAt: at(-7), status: 'delivered' },
    { asn: 'ASN-30430', lotNo: 'L2615', qty: 4800, customerId: 'halden', plant: 'Sunderland Assembly', shippedAt: at(0, -4), status: 'in_transit', eta: at(0, 14) },
    { asn: 'ASN-30416', lotNo: 'L1902', qty: 12000, customerId: 'halden', plant: 'Swindon Assembly', shippedAt: at(-4), status: 'delivered' },
    { asn: 'ASN-77120', lotNo: 'L1777', qty: 2000, customerId: 'arkvale', plant: 'Telford Truck Plant', shippedAt: at(-2), status: 'delivered' },
  ];
  // Rolling volume: weekly bulk deliveries over the last 13 weeks (scorecard denominator).
  for (let wk = 1; wk <= 13; wk++) {
    shipments.push({ asn: `ASN-H${String(29000 + wk)}`, lotNo: `HIST-H${wk}`, qty: 70000, customerId: 'halden', plant: wk % 2 ? 'Sunderland Assembly' : 'Swindon Assembly', shippedAt: at(-7 * wk - 1), status: 'delivered' });
    shipments.push({ asn: `ASN-A${String(77000 + wk)}`, lotNo: `HIST-A${wk}`, qty: 9000, customerId: 'arkvale', plant: 'Telford Truck Plant', shippedAt: at(-7 * wk - 2), status: 'delivered' });
  }

  const stock: QStock[] = [
    { location: 'Kelbrook FG Warehouse', lotNo: 'L2612', qty: 1200 },
    { location: 'Kelbrook FG Warehouse', lotNo: 'L2615', qty: 0 },
    { location: 'Kelbrook FG Warehouse', lotNo: 'L1902', qty: 3000 },
  ];

  const customers: QCustomer[] = [
    {
      id: 'halden', name: 'Halden Motor Works', aliases: ['Halden'], plants: ['Sunderland Assembly', 'Swindon Assembly'],
      emailDomains: ['haldenmotor.example'],
      csr: { containmentHours: 24, interimWorkingDays: 10, finalDays: 60, ppmGreenMax: 50, ppmYellowMax: 150, ppmWindowDays: 90, complaintFee: 750, lineStopCostPerMinute: 850 },
    },
    {
      id: 'arkvale', name: 'Arkvale Trucks', aliases: ['Arkvale'], plants: ['Telford Truck Plant'],
      emailDomains: ['arkvale.example'],
      csr: { containmentHours: 48, interimWorkingDays: 15, finalDays: 90, ppmGreenMax: 100, ppmYellowMax: 250, ppmWindowDays: 180, complaintFee: 400, lineStopCostPerMinute: 300 },
    },
  ];

  const escapes: QEscape[] = [
    { id: '8D-2026-031', customerId: 'halden', plant: 'Sunderland Assembly', partNo: '7741-B', lotNos: ['L2391'], defect: 'crack', defectQty: 12, reportedAt: at(-70), line: 'Press Line 3', containedAt: at(-69), interimAt: at(-62), closedAt: at(-41) },
    { id: '8D-2026-044', customerId: 'halden', plant: 'Swindon Assembly', partNo: '3108-A', lotNos: ['L1840'], defect: 'burr', defectQty: 30, reportedAt: at(-30), line: 'Press Line 2', containedAt: at(-29, -6), interimAt: at(-20) },
    { id: '8D-2026-038', customerId: 'arkvale', plant: 'Telford Truck Plant', partNo: '5520-C', lotNos: ['L1702'], defect: 'dimensional', defectQty: 8, reportedAt: at(-55), line: 'Press Line 1', containedAt: at(-54), interimAt: at(-45), closedAt: at(-20) },
  ];

  const calendar: WorkCalendar = {
    timeZone: 'Europe/London',
    // England & Wales bank holidays 2026-27 (Boxing Day 2026 falls on a Saturday: substitute Monday 28 Dec)
    holidays: ['2026-12-25', '2026-12-28', '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28'],
  };

  return { parts, lots, shipments, stock, customers, escapes, calendar, complaintAt: at(0, -1) };
}
