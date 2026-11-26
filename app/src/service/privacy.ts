/**
 * Personal data reporting (Atlassian user privacy requirements).
 * Weekly: report every accountId Nexura stores; erase the data of accounts Atlassian reports as closed.
 */
import { privacy } from '@forge/api';
import { sql } from '@forge/sql';
import { ensureSchema } from './schema-guard';

interface Row { id: string; at: string }

export async function reportPersonalData(): Promise<{ reported: number; closed: number }> {
  await ensureSchema();
  const res = await sql.executeRaw<Row>(`
    SELECT made_by AS id, MAX(updated_at) AS at FROM promises WHERE made_by IS NOT NULL AND made_by <> '' GROUP BY made_by
    UNION
    SELECT owner_account_id AS id, MAX(updated_at) AS at FROM promises WHERE owner_account_id IS NOT NULL AND owner_account_id <> '' GROUP BY owner_account_id
    UNION
    SELECT actor AS id, MAX(at) AS at FROM activity WHERE actor IS NOT NULL AND actor NOT IN ('nexura', 'jira', 'user') GROUP BY actor`);
  const latest = new Map<string, string>();
  for (const r of res.rows) {
    if (!r.id || r.id.length < 10) continue;
    const prev = latest.get(r.id);
    if (!prev || r.at > prev) latest.set(r.id, r.at);
  }
  const accounts = [...latest.entries()].map(([accountId, at]) => ({ accountId, updatedAt: new Date(at || Date.now()).toISOString() }));
  if (!accounts.length) return { reported: 0, closed: 0 };
  const updates = (await privacy.reportPersonalData(accounts)) ?? [];
  let closed = 0;
  for (const u of updates as { accountId: string; status: string }[]) {
    if (u.status !== 'closed') continue;
    closed++;
    // Erase: promises made by or owned by the closed account, and activity attributed to it.
    await sql.prepare('DELETE FROM activity WHERE actor = ? OR promise_id IN (SELECT id FROM promises WHERE made_by = ? OR owner_account_id = ?)').bindParams(u.accountId, u.accountId, u.accountId).execute();
    await sql.prepare('DELETE FROM promises WHERE made_by = ? OR owner_account_id = ?').bindParams(u.accountId, u.accountId).execute();
  }
  return { reported: accounts.length, closed };
}
