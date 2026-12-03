/**
 * Personal data reporting (Atlassian user privacy requirements).
 * Weekly: report every accountId Nexura stores; erase it when Atlassian reports the account closed.
 */
import { privacy } from '@forge/api';
import { sql } from '@forge/sql';
import { listEscapes, saveEscape } from '../db/quality';
import { ensureSchema } from './schema-guard';

export async function reportPersonalData(): Promise<{ reported: number; closed: number }> {
  await ensureSchema();
  const latest = new Map<string, string>();
  const seen = (id: string | null | undefined, at: string) => {
    if (id && id.length >= 10 && at > (latest.get(id) ?? '')) latest.set(id, at);
  };
  const acts = await sql.executeRaw<{ id: string; at: string }>("SELECT actor AS id, MAX(at) AS at FROM activity WHERE actor IS NOT NULL AND actor NOT IN ('nexura', 'user') GROUP BY actor");
  for (const a of acts.rows) seen(a.id, a.at);
  const escapes = await listEscapes(5000);
  for (const e of escapes) seen(e.eightD?.d6Implemented?.verifiedBy, e.eightD?.d6Implemented?.at ?? e.escape.reportedAt);
  const accounts = [...latest.entries()].map(([accountId, at]) => ({ accountId, updatedAt: new Date(at || Date.now()).toISOString() }));
  if (!accounts.length) return { reported: 0, closed: 0 };
  const updates = (await privacy.reportPersonalData(accounts)) ?? [];
  let closed = 0;
  for (const u of updates as { accountId: string; status: string }[]) {
    if (u.status !== 'closed') continue;
    closed++;
    await sql.prepare('DELETE FROM activity WHERE actor = ?').bindParams(u.accountId).execute();
    for (const e of escapes) {
      if (e.eightD?.d6Implemented?.verifiedBy !== u.accountId) continue;
      e.eightD.d6Implemented.verifiedBy = undefined;
      await saveEscape(e, null);
    }
  }
  return { reported: accounts.length, closed };
}
