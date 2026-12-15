/**
 * Register import: turns a supplier's own CSV exports (ERP, MES, Excel) into the register.
 * The five files are recognised by their column headings. Every problem is reported with its file
 * and row, and nothing is imported while any row is wrong: a half-loaded register would give a
 * wrong containment scope.
 */
import { zonedInstant } from './calendar.js';
import type { LotStatus, QCustomer, QLot, QPart, QShipment, QStock } from './types.js';

export type RegisterKind = 'customer' | 'part' | 'lot' | 'shipment' | 'stock';
export type DateOrder = 'dmy' | 'mdy';

export interface Register { customers: QCustomer[]; parts: QPart[]; lots: QLot[]; shipments: QShipment[]; stock: QStock[] }
export interface ImportProblem { file: string; row?: number; message: string }
export interface ImportResult {
  register: Register;
  files: { name: string; kind: RegisterKind | null; rows: number }[];
  problems: ImportProblem[];
}

/** Columns per file. The first name is the one in the template; the others are common ERP headings. */
export const REGISTER_COLUMNS: Record<RegisterKind, { name: string; also: string[]; required?: boolean }[]> = {
  customer: [
    { name: 'customer_id', also: ['id', 'customer', 'customer code'], required: true },
    { name: 'name', also: ['customer name', 'company'], required: true },
    { name: 'plants', also: ['plant', 'sites'], required: true },
    { name: 'email_domains', also: ['email domain', 'domain', 'domains'], required: true },
    { name: 'containment_hours', also: ['d3 hours'], required: true },
    { name: 'interim_working_days', also: ['interim 8d working days', 'interim days'], required: true },
    { name: 'final_days', also: ['final 8d days'], required: true },
    { name: 'ppm_green_max', also: ['ppm green'], required: true },
    { name: 'ppm_yellow_max', also: ['ppm yellow'], required: true },
    { name: 'ppm_window_days', also: ['ppm window'], required: true },
    { name: 'complaint_fee', also: [] },
    { name: 'line_stop_cost_per_minute', also: ['line stop cost'] },
  ],
  part: [
    { name: 'part_no', also: ['part', 'part number', 'material', 'item'], required: true },
    { name: 'name', also: ['part name', 'description'], required: true },
    { name: 'customer_id', also: ['customer', 'customer code'] },
    { name: 'customer_part_no', also: ['customer part number', 'cpn'] },
    { name: 'line', also: ['production line', 'work center', 'work centre'] },
    { name: 'tool', also: ['die', 'mould', 'mold'] },
    { name: 'safety', also: ['safety part', 'special characteristic'] },
    { name: 'unit_cost', also: ['cost', 'standard cost'] },
  ],
  lot: [
    { name: 'lot_no', also: ['lot', 'lot number', 'batch', 'batch number'], required: true },
    { name: 'part_no', also: ['part', 'part number', 'material', 'item'], required: true },
    { name: 'line', also: ['production line', 'work center', 'work centre'], required: true },
    { name: 'produced_at', also: ['produced', 'production date', 'production start'], required: true },
    { name: 'qty', also: ['quantity', 'pieces'], required: true },
    { name: 'tool', also: ['die', 'mould', 'mold'] },
    { name: 'material_lots', also: ['material lot', 'raw material lot', 'coil', 'heat'] },
    { name: 'status', also: ['lot status'] },
  ],
  shipment: [
    { name: 'asn', also: ['shipment', 'delivery', 'delivery note', 'asn number'], required: true },
    { name: 'lot_no', also: ['lot', 'lot number', 'batch', 'batch number'], required: true },
    { name: 'qty', also: ['quantity', 'pieces'], required: true },
    { name: 'customer_id', also: ['customer', 'customer code'], required: true },
    { name: 'plant', also: ['ship to', 'destination'], required: true },
    { name: 'shipped_at', also: ['shipped', 'ship date'], required: true },
    { name: 'status', also: ['shipment status'], required: true },
    { name: 'eta', also: ['expected arrival', 'arrival'] },
  ],
  stock: [
    { name: 'location', also: ['warehouse', 'storage location'], required: true },
    { name: 'lot_no', also: ['lot', 'lot number', 'batch', 'batch number'], required: true },
    { name: 'qty', also: ['quantity', 'pieces', 'on hand'], required: true },
  ],
};

const norm = (s: string) => s.toLowerCase().replace(/[\s_\-./]+/g, ' ').trim();

/** CSV with quotes; the delimiter (comma, semicolon or tab) is taken from the heading row. */
export function parseCsv(text: string): { row: number; cells: string[] }[] {
  const src = text.replace(/^﻿/, '');
  const head = src.slice(0, src.search(/\r?\n|$/));
  const count = (d: string) => head.split(d).length;
  const delim = ['\t', ';', ','].reduce((best, d) => (count(d) > count(best) ? d : best), ',');
  const out: { row: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let row = 1;
  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) out.push({ row, cells });
    cells = []; cell = ''; row++;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === delim) { cells.push(cell.trim()); cell = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (cell || cells.length) endRow();
  return out;
}

function matchColumns(kind: RegisterKind, head: string[]): Map<string, number> {
  const at = new Map<string, number>();
  const names = head.map(norm);
  for (const col of REGISTER_COLUMNS[kind]) {
    const i = [col.name, ...col.also].map((x) => names.indexOf(norm(x))).find((x) => x >= 0);
    if (i !== undefined) at.set(col.name, i);
  }
  return at;
}

const missingColumns = (kind: RegisterKind, at: Map<string, number>) => REGISTER_COLUMNS[kind].filter((c) => c.required && !at.has(c.name)).map((c) => c.name);

/** The most specific file type whose required columns are all present (shipments before lots before stock). */
export function detectKind(head: string[]): RegisterKind | null {
  return (['customer', 'shipment', 'lot', 'stock', 'part'] as RegisterKind[]).find((k) => !missingColumns(k, matchColumns(k, head)).length) ?? null;
}

const pad = (x: number) => String(x).padStart(2, '0');

/** `2026-12-02`, `2026-12-02 14:30`, ISO with an offset, or `02/12/2026 14:30` in the chosen order. Plant time. */
export function parseWhen(s: string, timeZone: string, order: DateOrder = 'dmy'): string | null {
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) { const ms = Date.parse(s); return Number.isNaN(ms) ? null : new Date(ms).toISOString(); }
  const time = String.raw`(?:[T\s]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?`;
  const iso = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})${time}$`).exec(s);
  const loc = new RegExp(String.raw`^(\d{1,2})[/.](\d{1,2})[/.](\d{4})${time}$`).exec(s);
  if (!iso && !loc) return null;
  const m = (iso ?? loc)!;
  const [y, mo, d] = iso ? [+m[1]!, +m[2]!, +m[3]!] : order === 'dmy' ? [+m[3]!, +m[2]!, +m[1]!] : [+m[3]!, +m[1]!, +m[2]!];
  const [hh, mm] = [+(m[4] ?? 0), +(m[5] ?? 0)];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || hh > 23 || mm > 59) return null;
  return zonedInstant(`${y}-${pad(mo)}-${pad(d)}`, hh, mm, 0, timeZone);
}

/** `1200`, `1,200`, `3.85`. Null when it is not a non-negative number. */
function parseNum(s: string): number | null {
  const x = s.replace(/\s/g, '');
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(x)) return Number(x.replace(/,/g, ''));
  return /^\d+(?:\.\d+)?$/.test(x) ? Number(x) : null;
}

const many = (s: string) => s.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
const key = (s: string) => s.trim().toUpperCase();

export function importRegister(
  files: { name: string; text: string }[],
  opts: { timeZone: string; dateOrder?: DateOrder; existing?: Pick<Register, 'customers' | 'parts' | 'lots'>; maxRows?: number },
): ImportResult {
  const problems: ImportProblem[] = [];
  const seenFiles: ImportResult['files'] = [];
  const sheets: { name: string; kind: RegisterKind; at: Map<string, number>; rows: { row: number; cells: string[] }[] }[] = [];
  const maxRows = opts.maxRows ?? 3000;

  for (const f of files) {
    const all = parseCsv(f.text);
    const head = all[0]?.cells ?? [];
    const kind = detectKind(head);
    const rows = all.slice(1);
    seenFiles.push({ name: f.name, kind, rows: rows.length });
    if (!kind) {
      problems.push({ file: f.name, message: head.length ? `Not recognised from its headings (${head.slice(0, 8).join(', ')}). Compare it with the templates.` : 'The file is empty.' });
      continue;
    }
    if (!rows.length) problems.push({ file: f.name, message: 'The file has headings but no rows.' });
    sheets.push({ name: f.name, kind, at: matchColumns(kind, head), rows });
  }
  const total = sheets.reduce((a, s) => a + s.rows.length, 0);
  if (total > maxRows) problems.push({ file: 'All files', message: `${total} rows is more than one import takes (${maxRows}). Split the files and import them one after another.` });

  const reg: Register = { customers: [], parts: [], lots: [], shipments: [], stock: [] };
  if (total > maxRows) return { register: reg, files: seenFiles, problems };

  const customers = new Map<string, QCustomer>((opts.existing?.customers ?? []).map((c) => [key(c.id), c]));
  const parts = new Map<string, QPart>((opts.existing?.parts ?? []).map((p) => [key(p.partNo), p]));
  const lots = new Map<string, QLot>((opts.existing?.lots ?? []).map((l) => [key(l.lotNo), l]));
  const newParts = new Map<string, QPart>();
  const seen = new Set<string>();

  // Customers first, stock last, whatever order the files came in: each row may point at earlier files.
  for (const kind of ['customer', 'part', 'lot', 'shipment', 'stock'] as RegisterKind[]) {
    for (const s of sheets.filter((x) => x.kind === kind)) {
      for (const { row, cells } of s.rows) {
        const before = problems.length;
        const bad = (message: string) => problems.push({ file: s.name, row, message });
        const get = (c: string) => { const i = s.at.get(c); return i === undefined ? '' : cells[i] ?? ''; };
        const need = (c: string, max = 80) => { const v = get(c); if (!v) bad(`${c} is empty.`); else if (v.length > max) bad(`${c} is longer than ${max} characters.`); return v; };
        const number = (c: string, o: { optional?: boolean; whole?: boolean } = {}) => {
          const v = get(c);
          if (!v) { if (!o.optional) bad(`${c} is empty.`); return undefined; }
          const x = parseNum(v);
          if (x === null || (o.whole && !Number.isInteger(x))) { bad(`${c} "${v}" is not a ${o.whole ? 'whole ' : ''}number.`); return undefined; }
          return x;
        };
        const when = (c: string, optional = false) => {
          const v = get(c);
          if (!v) { if (!optional) bad(`${c} is empty.`); return undefined; }
          const x = parseWhen(v, opts.timeZone, opts.dateOrder);
          if (!x) bad(`${c} "${v}" is not a date. Use 2026-12-31 14:30 or ${opts.dateOrder === 'mdy' ? '12/31/2026' : '31/12/2026'} 14:30.`);
          return x ?? undefined;
        };
        const customer = (v: string) => { const c = customers.get(key(v)) ?? [...customers.values()].find((x) => key(x.name) === key(v)); if (v && !c) bad(`customer "${v}" is not in the customers file.`); return c; };
        const once = (id: string) => { const k = `${kind}|${id}`; if (seen.has(k)) bad(`the same ${kind} appears twice.`); seen.add(k); };

        if (kind === 'customer') {
          const id = need('customer_id', 40);
          const green = number('ppm_green_max'); const yellow = number('ppm_yellow_max');
          if (green !== undefined && yellow !== undefined && yellow < green) bad('ppm_yellow_max is below ppm_green_max.');
          const c: QCustomer = {
            id, name: need('name'), plants: many(need('plants', 400)), emailDomains: many(need('email_domains', 400)).map((x) => x.toLowerCase().replace(/^@/, '')),
            csr: {
              containmentHours: number('containment_hours') ?? 0, interimWorkingDays: number('interim_working_days', { whole: true }) ?? 0, finalDays: number('final_days', { whole: true }) ?? 0,
              ppmGreenMax: green ?? 0, ppmYellowMax: yellow ?? 0, ppmWindowDays: number('ppm_window_days', { whole: true }) ?? 0,
              complaintFee: number('complaint_fee', { optional: true }), lineStopCostPerMinute: number('line_stop_cost_per_minute', { optional: true }),
            },
          };
          once(key(id));
          if (problems.length === before) { reg.customers.push(c); customers.set(key(id), c); }
        } else if (kind === 'part') {
          const partNo = need('part_no', 60);
          const c = customer(get('customer_id'));
          const cpn = get('customer_part_no');
          if (cpn && !get('customer_id')) bad('customer_part_no needs a customer_id.');
          if (c) once(`${key(partNo)}|${key(c.id)}`); else once(key(partNo));
          const prev = newParts.get(key(partNo)); // one row per customer of the same part
          const safety = get('safety');
          if (safety && !/^(?:y|yes|true|1|x|n|no|false|0)$/i.test(safety)) bad(`safety "${safety}" should be yes or no.`);
          const p: QPart = {
            partNo: prev?.partNo ?? partNo, name: need('name', 120),
            customerPartNos: { ...(prev?.customerPartNos ?? {}), ...(c && cpn ? { [c.id]: cpn } : {}) },
            line: get('line') || prev?.line, tool: get('tool') || prev?.tool,
            safety: /^(?:y|yes|true|1|x)$/i.test(safety) || prev?.safety || false, unitCost: number('unit_cost', { optional: true }) ?? prev?.unitCost,
          };
          if (problems.length === before) { newParts.set(key(partNo), p); parts.set(key(partNo), p); }
        } else if (kind === 'lot') {
          const lotNo = need('lot_no', 40);
          const pn = need('part_no', 60);
          const part = parts.get(key(pn));
          if (pn && !part) bad(`part "${pn}" is not in the parts file.`);
          const st = (get('status') || 'released').toLowerCase().replace(/[\s-]+/g, '_');
          const status = ({ released: 'released', ok: 'released', on_hold: 'on_hold', hold: 'on_hold', blocked: 'on_hold', scrapped: 'scrapped', scrap: 'scrapped' } as Record<string, LotStatus>)[st];
          if (!status) bad(`status "${get('status')}" should be released, on_hold or scrapped.`);
          const l = { lotNo, partNo: part?.partNo ?? pn, line: need('line'), tool: get('tool') || part?.tool, producedAt: when('produced_at') ?? '', qty: number('qty', { whole: true }) ?? 0, materialLots: many(get('material_lots')), status: status ?? 'released' } satisfies QLot;
          once(key(lotNo));
          if (problems.length === before) { reg.lots.push(l); lots.set(key(lotNo), l); }
        } else if (kind === 'shipment') {
          const asn = need('asn', 50);
          const ln = need('lot_no', 40);
          const c = customer(need('customer_id'));
          const plantIn = need('plant');
          const plant = c?.plants.find((x) => key(x) === key(plantIn));
          if (c && plantIn && !plant) bad(`plant "${plantIn}" is not one of ${c.name}'s plants (${c.plants.join(', ')}).`);
          const st = need('status').toLowerCase().replace(/[\s-]+/g, '_');
          if (st && !['in_transit', 'delivered'].includes(st)) bad(`status "${get('status')}" should be in_transit or delivered.`);
          const lot = lots.get(key(ln));
          const sh = { asn, lotNo: lot?.lotNo ?? ln, qty: number('qty', { whole: true }) ?? 0, customerId: c?.id ?? '', plant: plant ?? plantIn, shippedAt: when('shipped_at') ?? '', status: st === 'in_transit' ? 'in_transit' : 'delivered', eta: when('eta', true) } satisfies QShipment;
          // Old deliveries may name lots that are no longer in the export; they still count for the PPM scorecard.
          if (!lot && sh.status === 'in_transit' && ln) bad(`lot "${ln}" is on the road but not in the lots file.`);
          once(`${key(asn)}|${key(ln)}`);
          if (problems.length === before) reg.shipments.push(sh);
        } else {
          const location = need('location', 50);
          const ln = need('lot_no', 40);
          const lot = lots.get(key(ln));
          if (ln && !lot) bad(`lot "${ln}" is not in the lots file.`);
          const st: QStock = { location, lotNo: lot?.lotNo ?? ln, qty: number('qty', { whole: true }) ?? 0 };
          once(`${key(location)}|${key(ln)}`);
          if (problems.length === before) reg.stock.push(st);
        }
      }
    }
  }
  reg.parts = [...newParts.values()];
  return { register: reg, files: seenFiles, problems };
}
