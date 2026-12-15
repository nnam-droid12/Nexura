/**
 * The supplier's own register, imported from CSV files (ERP, MES or Excel exports). Admins only.
 * Parsing and checks live in @nexura/core; this stores the result beside (never inside) the demo.
 */
import { importRegister, type DateOrder, type ImportProblem, type ImportResult } from '@nexura/core';
import { addActivity } from '../db/activity';
import { countEntities, countEntitiesBySource, deleteEntitiesBySource, deleteStaleEntities, listEntities, upsertEntities } from '../db/quality';
import { getSettings } from '../settings';
import { ensureSchema } from './schema-guard';

export interface UploadedFile { name: string; /** base64, from the file picker */ data?: string; text?: string }
export interface ImportReport { ok: boolean; saved: boolean; files: ImportResult['files']; problems: ImportProblem[]; problemCount: number; counts: Record<string, number> }

/** Excel on Windows still writes "CSV" in the old Western code page: fall back when UTF-8 does not fit. */
function decode(f: UploadedFile): string {
  if (f.text !== undefined) return f.text;
  const raw = String(f.data ?? '').replace(/^data:[^,]*;base64,/, '');
  if (!/^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(raw)) return raw; // already text
  const buf = Buffer.from(raw, 'base64');
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le');
  const s = buf.toString('utf8');
  return s.includes('�') ? buf.toString('latin1') : s;
}

export async function runImport(args: { files: UploadedFile[]; save: boolean; replace: boolean; dateOrder: DateOrder; by: string }): Promise<ImportReport> {
  await ensureSchema();
  if (!args.files.length) throw new Error('Choose at least one CSV file.');
  const started = new Date().toISOString();
  const keep = args.replace ? (['demo', 'assets'] as const) : undefined;
  const [customers, parts, lots] = await Promise.all([
    listEntities<import('@nexura/core').QCustomer>('customer', 20000, keep),
    listEntities<import('@nexura/core').QPart>('part', 20000, keep),
    listEntities<import('@nexura/core').QLot>('lot', 20000, keep),
  ]);
  const r = importRegister(args.files.slice(0, 10).map((f) => ({ name: String(f.name).slice(0, 120), text: decode(f) })), {
    timeZone: (await getSettings()).quality.timeZone, dateOrder: args.dateOrder, existing: { customers, parts, lots },
  });
  const counts = { customer: r.register.customers.length, part: r.register.parts.length, lot: r.register.lots.length, shipment: r.register.shipments.length, stock: r.register.stock.length };
  const ok = r.problems.length === 0;
  const report: ImportReport = { ok, saved: false, files: r.files, problems: r.problems.slice(0, 25), problemCount: r.problems.length, counts };
  if (!ok || !args.save) return report;

  await upsertEntities('customer', r.register.customers, 'import');
  await upsertEntities('part', r.register.parts, 'import');
  await upsertEntities('lot', r.register.lots, 'import');
  await upsertEntities('shipment', r.register.shipments, 'import');
  await upsertEntities('stock', r.register.stock, 'import');
  // New rows are in before the old ones go, so the register is never empty in between.
  if (args.replace) await deleteStaleEntities('import', started);
  await addActivity({ at: new Date().toISOString(), kind: 'import', issue_key: null, actor: args.by, summary: `Register imported: ${Object.entries(counts).filter(([, v]) => v).map(([k, v]) => `${v} ${k} rows`).join(', ')}.` });
  return { ...report, saved: true };
}

export async function registerStatus() {
  await ensureSchema();
  return { imported: await countEntitiesBySource('import'), total: await countEntities(), projects: (await getSettings()).quality.projects };
}

export async function removeImported(by: string): Promise<void> {
  await ensureSchema();
  await deleteEntitiesBySource('import');
  await addActivity({ at: new Date().toISOString(), kind: 'import', issue_key: null, actor: by, summary: 'Imported register removed.' });
}
