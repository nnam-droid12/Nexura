/** Audit trail of what Nexura did; its latest id also drives the UI's polling fallback. */
import { sql } from '@forge/sql';

export interface Activity { at: string; kind: string; issue_key: string | null; actor: string | null; summary: string | null }

export async function addActivity(a: Activity): Promise<void> {
  await sql
    .prepare('INSERT INTO activity (at, kind, promise_id, issue_key, actor, summary) VALUES (?, ?, NULL, ?, ?, ?)')
    .bindParams(a.at, a.kind, a.issue_key, a.actor, a.summary?.slice(0, 1000) ?? null)
    .execute();
}

export async function latestActivityId(): Promise<number> {
  const res = await sql.prepare<{ id: number | null }>('SELECT MAX(id) AS id FROM activity').execute();
  return Number(res.rows[0]?.id ?? 0);
}
