import { describe, expect, it } from 'vitest';
import { analyzeEscape, containmentDraft, draftText, EXAMPLE_COMPLAINT, exampleRegisterCsv, importRegister, parseCsv, parseWhen } from '../src/index.js';

const NOW = '2026-12-02T09:00:00Z'; // Wednesday
const TZ = 'Europe/London';
const files = () => exampleRegisterCsv(new Date(NOW));
const edit = (name: string, f: (t: string) => string) => files().map((x) => (x.name === name ? { ...x, text: f(x.text) } : x));

describe('register import', () => {
  it('a supplier nothing like the demo works end to end from five CSV files, in any order', () => {
    const r = importRegister(files().reverse(), { timeZone: TZ });
    expect(r.problems).toEqual([]);
    expect(r.files.map((f) => f.kind).sort()).toEqual(['customer', 'lot', 'part', 'shipment', 'stock']);
    const world = { ...r.register, escapes: [], calendar: { timeZone: TZ, holidays: [] } };
    const a = analyzeEscape({ id: 'E', text: `${EXAMPLE_COMPLAINT.subject}\n${EXAMPLE_COMPLAINT.body}`, reportedAt: NOW, now: NOW, world });
    expect(a.escape).toMatchObject({ customerId: 'norvik', partNo: 'GH-300', lotNos: ['G5107'], defect: 'porosity', defectQty: 25 });
    // The same aluminium melt went into a different part.
    expect(a.exposure!.suspects.map((s) => s.lot.lotNo).sort()).toEqual(['G5107', 'P2040']);
    expect(a.exposure!.totals).toMatchObject({ delivered: 600, inTransit: 1100, warehouse: 700 });
    expect(a.lineStop!.runoutAt).toBe('2026-12-02T21:00:00.000Z'); // 180 pcs at 15 an hour
    // One truck with two suspect lots: one task that stops both.
    const stop = a.actions.filter((x) => x.kind === 'intercept');
    expect(stop).toHaveLength(1);
    expect(stop[0]!.qty).toBe(1100);
    const t = draftText(containmentDraft(stop[0]!, a, world));
    expect(t).toMatch(/300 pcs of lot G5107 \(GH-300\)/);
    expect(t).toMatch(/800 pcs of lot P2040 \(PC-118\)/);
  });

  it('reads Excel exports: semicolons, tabs, quotes, BOM and common ERP headings', () => {
    expect(parseCsv('﻿a;b\r\n"x;1";"say ""hi"""\r\n\r\n2;3')).toEqual([{ row: 1, cells: ['a', 'b'] }, { row: 2, cells: ['x;1', 'say "hi"'] }, { row: 4, cells: ['2', '3'] }]);
    const r = importRegister([
      ...files().slice(0, 2),
      { name: 'batches.txt', text: 'Batch Number\tMaterial\tWork Center\tProduction Date\tQuantity\tHeat\n B1 \tgh-300\tCell 2\t02/12/2026 06:30\t1,200\tH9' },
    ], { timeZone: TZ });
    expect(r.problems).toEqual([]);
    expect(r.register.lots[0]).toMatchObject({ lotNo: 'B1', partNo: 'GH-300', qty: 1200, producedAt: '2026-12-02T06:30:00.000Z', materialLots: ['H9'] });
  });

  it('dates: plant time, day or month first, and no impossible dates', () => {
    expect(parseWhen('2026-07-01 08:00', TZ)).toBe('2026-07-01T07:00:00.000Z');
    expect(parseWhen('03/12/2026', TZ, 'dmy')).toBe('2026-12-03T00:00:00.000Z');
    expect(parseWhen('03/12/2026', TZ, 'mdy')).toBe('2026-03-12T00:00:00.000Z');
    expect(parseWhen('31/02/2026', TZ)).toBeNull();
    expect(parseWhen('soon', TZ)).toBeNull();
  });

  it('names the file, row and reason for every problem', () => {
    const r = importRegister(edit('lots.csv', (t) => t.replace('G5101,GH-300', 'G5101,GH-999').replace(',900,AL-7719', ',lots,AL-7719')), { timeZone: TZ });
    expect(r.problems).toContainEqual({ file: 'lots.csv', row: 2, message: 'part "GH-999" is not in the parts file.' });
    expect(r.problems).toContainEqual({ file: 'lots.csv', row: 3, message: 'qty "lots" is not a whole number.' });
  });

  it('checks plants, statuses, duplicates and unknown files', () => {
    const msgs = (fs: { name: string; text: string }[]) => importRegister(fs, { timeZone: TZ }).problems.map((p) => p.message).join('\n');
    expect(msgs(edit('shipments.csv', (t) => t.replace('Gothenburg Powertrain', 'Oslo')))).toMatch(/"Oslo" is not one of Norvik Auto's plants/);
    expect(msgs(edit('shipments.csv', (t) => t.replace('delivered', 'lost')))).toMatch(/should be in_transit or delivered/);
    expect(msgs(edit('stock.csv', (t) => `${t}Brightwell Finished Goods,P2040,5\n`))).toMatch(/appears twice/);
    expect(msgs([{ name: 'x.csv', text: 'foo,bar\n1,2' }])).toMatch(/Not recognised/);
  });

  it('a later file can point at what is already in the register', () => {
    const first = importRegister(files(), { timeZone: TZ }).register;
    const r = importRegister([files()[4]!], { timeZone: TZ, existing: first });
    expect(r.problems).toEqual([]);
    expect(r.register.stock).toHaveLength(2);
    expect(r.register.parts).toEqual([]);
  });
});
