/**
 * The quality register (parts, lots, shipments, stock, customers) and escape records on Forge SQL.
 * The register is a mirror: loaded by the demo loader, CSV import or an Assets sync,
 * and read by the deterministic core in milliseconds from triggers.
 */
import { sql } from '@forge/sql';
import type { EightD, QCustomer, QEscape, QLot, QPart, QShipment, QStock, QualityWorld, SortResult, WorkCalendar, SuspectPolicy } from '@nexura/core';

export type EntityKind = 'part' | 'lot' | 'shipment' | 'stock' | 'customer';
type Source = 'demo' | 'import' | 'assets';

interface EntityRow { kind: string; id: string; body: string; source: string }

const now = () => new Date().toISOString();
/** Forge SQL does not accept a bound LIMIT: inline a clamped integer instead. */
const lim = (n: number) => Math.max(1, Math.min(50000, Math.floor(Number(n) || 1)));

function keyOf(kind: EntityKind, e: unknown): { id: string; ref1?: string; ref2?: string; at?: string } {
  switch (kind) {
    case 'part': { const p = e as QPart; return { id: p.partNo, ref1: p.line }; }
    case 'lot': { const l = e as QLot; return { id: l.lotNo, ref1: l.partNo, ref2: l.line, at: l.producedAt }; }
    case 'shipment': { const s = e as QShipment; return { id: s.asn, ref1: s.lotNo, ref2: s.customerId, at: s.shippedAt }; }
    case 'stock': { const s = e as QStock; return { id: `${s.location}|${s.lotNo}`, ref1: s.lotNo, ref2: s.location }; }
    case 'customer': { const c = e as QCustomer; return { id: c.id, ref1: c.name }; }
  }
}

/** Rows per INSERT: an import of thousands of rows has to finish inside one resolver call. */
const BATCH = 50;

export async function upsertEntities(kind: EntityKind, items: unknown[], source: Source): Promise<number> {
  const at = now();
  for (let i = 0; i < items.length; i += BATCH) {
    const rows = items.slice(i, i + BATCH);
    const params = rows.flatMap((e) => {
      const k = keyOf(kind, e);
      // An imported shipment can carry several lots, one row each.
      const id = kind === 'shipment' && source === 'import' ? `${k.id}|${k.ref1}` : k.id;
      return [kind, id, k.ref1 ?? null, k.ref2 ?? null, k.at ?? null, JSON.stringify(e), source, at];
    });
    await sql
      .prepare(`INSERT INTO q_entities (kind, id, ref1, ref2, at, body, source, updated_at) VALUES ${rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}
        ON DUPLICATE KEY UPDATE ref1 = VALUES(ref1), ref2 = VALUES(ref2), at = VALUES(at), body = VALUES(body), source = VALUES(source), updated_at = VALUES(updated_at)`)
      .bindParams(...params)
      .execute();
  }
  return items.length;
}

export async function listEntities<T>(kind: EntityKind, limit = 20000, sources?: readonly Source[]): Promise<T[]> {
  const res = await sql.prepare<EntityRow>(`SELECT kind, id, body, source FROM q_entities WHERE kind = ?${sources ? ` AND source IN (${sources.map(() => '?').join(', ')})` : ''} LIMIT ${lim(limit)}`).bindParams(kind, ...(sources ?? [])).execute();
  return res.rows.map((r) => JSON.parse(r.body) as T);
}

export async function countEntitiesBySource(source: Source): Promise<Record<string, number>> {
  const res = await sql.prepare<{ kind: string; n: number }>('SELECT kind, COUNT(*) AS n FROM q_entities WHERE source = ? GROUP BY kind').bindParams(source).execute();
  return Object.fromEntries(res.rows.map((r) => [r.kind, Number(r.n)]));
}

/** Rows of a source not written since `before` (what a replacing import leaves behind). */
export async function deleteStaleEntities(source: Source, before: string): Promise<void> {
  await sql.prepare('DELETE FROM q_entities WHERE source = ? AND updated_at < ?').bindParams(source, before).execute();
}

export async function countEntities(): Promise<Record<string, number>> {
  const res = await sql.prepare<{ kind: string; n: number }>('SELECT kind, COUNT(*) AS n FROM q_entities GROUP BY kind').execute();
  return Object.fromEntries(res.rows.map((r) => [r.kind, Number(r.n)]));
}

export async function deleteEntitiesBySource(source: Source): Promise<void> {
  await sql.prepare('DELETE FROM q_entities WHERE source = ?').bindParams(source).execute();
}

// ---------------- escapes ----------------

export type EscapeStage = 'new' | 'containing' | 'contained' | 'interim_sent' | 'closed' | 'needs_info';

export interface EscapeTask { key: string; actionKey: string; title: string; kind: string }

export interface EscapeRecord {
  escape: QEscape;
  stage: EscapeStage;
  text: string;
  /** Only the domain, as `@example.com`: the person's address is not kept. */
  reporterEmail?: string;
  overrides?: { customerId?: string; partNo?: string; lotNos?: string[]; defectQty?: number; plant?: string };
  tasks: EscapeTask[];
  eightD: EightD;
  sorts: SortResult[];
  /** Clock alerts already posted, e.g. `containment:due_soon`. */
  alerts: string[];
  questions: string[];
  demo?: boolean;
  /** Barcode facts decoded from label photos on the complaint. */
  labels?: { file: string; facts: import('@nexura/core').LabelFacts }[];
  /** Linked work item where the Photo Inspector agent inspects the complaint's photos. */
  inspection?: { key: string; assigned: boolean; at: string };
  /** The customer's email replies that carried stock figures (they update the line-stop countdown). */
  replies?: import('@nexura/core').CustomerReply[];
  /** Demo only: hours the escape was moved into the past with "skip ahead". */
  skippedHours?: number;
}

interface EscapeRow { id: string; body: string }

export async function saveEscape(r: EscapeRecord, nextDueAt: string | null): Promise<void> {
  const e = r.escape;
  await sql
    .prepare(`INSERT INTO q_escapes (id, issue_key, customer_id, part_no, defect, reported_at, stage, next_due_at, body, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE customer_id = VALUES(customer_id), part_no = VALUES(part_no), defect = VALUES(defect), stage = VALUES(stage), next_due_at = VALUES(next_due_at), body = VALUES(body), updated_at = VALUES(updated_at)`)
    .bindParams(e.id, e.issueKey ?? e.id, e.customerId || null, e.partNo || null, e.defect, e.reportedAt, r.stage, nextDueAt, JSON.stringify(r), now())
    .execute();
}

/** Rewrite the stored record only; its deadline and stage columns stay as they are. */
export async function rewriteEscape(r: EscapeRecord): Promise<void> {
  await sql.prepare('UPDATE q_escapes SET body = ? WHERE id = ?').bindParams(JSON.stringify(r), r.escape.id).execute();
}

export async function getEscapeByIssue(issueKey: string): Promise<EscapeRecord | null> {
  const res = await sql.prepare<EscapeRow>('SELECT id, body FROM q_escapes WHERE issue_key = ?').bindParams(issueKey).execute();
  return res.rows[0] ? (JSON.parse(res.rows[0].body) as EscapeRecord) : null;
}

export async function listEscapes(limit = 500): Promise<EscapeRecord[]> {
  const res = await sql.prepare<EscapeRow>(`SELECT id, body FROM q_escapes ORDER BY reported_at DESC LIMIT ${lim(limit)}`).execute();
  return res.rows.map((r) => JSON.parse(r.body) as EscapeRecord);
}

/** Open escapes whose next deadline is before `until` (for the clock check). */
export async function listEscapesDueBefore(until: string): Promise<EscapeRecord[]> {
  const res = await sql
    .prepare<EscapeRow>("SELECT id, body FROM q_escapes WHERE stage NOT IN ('closed') AND next_due_at IS NOT NULL AND next_due_at <= ? ORDER BY next_due_at LIMIT 200")
    .bindParams(until)
    .execute();
  return res.rows.map((r) => JSON.parse(r.body) as EscapeRecord);
}

export async function deleteEscapes(filter: { demo?: boolean; issueKeys?: string[] }): Promise<number> {
  const all = await listEscapes(5000);
  const doomed = all.filter((r) => (filter.demo && r.demo) || filter.issueKeys?.includes(r.escape.issueKey ?? ''));
  for (const r of doomed) await sql.prepare('DELETE FROM q_escapes WHERE id = ?').bindParams(r.escape.id).execute();
  return doomed.length;
}

/** Everything the core needs, from the register plus escape history. */
export async function loadWorld(cfg: { calendar: WorkCalendar; policy?: SuspectPolicy; logistics?: QualityWorld['logistics']; rates?: QualityWorld['rates'] }): Promise<QualityWorld> {
  const [parts, lots, shipments, stock, customers, escapes] = await Promise.all([
    listEntities<QPart>('part'),
    listEntities<QLot>('lot'),
    listEntities<QShipment>('shipment'),
    listEntities<QStock>('stock'),
    listEntities<QCustomer>('customer'),
    listEscapes(5000),
  ]);
  return { parts, lots, shipments, stock, customers, escapes: escapes.map((r) => r.escape), calendar: cfg.calendar, policy: cfg.policy, logistics: cfg.logistics, rates: cfg.rates };
}

/** Delete everything Nexura stores about quality escapes and the register. */
export async function purgeAll(): Promise<void> {
  await sql.executeRaw('DELETE FROM q_escapes');
  await sql.executeRaw('DELETE FROM q_entities');
  await sql.executeRaw('DELETE FROM activity');
}
