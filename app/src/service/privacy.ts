/**
 * Personal data reporting (Atlassian user privacy requirements).
 * Weekly: report every accountId Nexura stores. When Atlassian reports an account closed, erase the id and
 * the name kept with it; when it reports a change, read the name again.
 */
import api, { privacy, route } from '@forge/api';
import { sql } from '@forge/sql';
import { listEscapes, rewriteEscape } from '../db/quality';
import { getDraft, saveDraft, type StoredDraft } from './crew';
import { domainOnly } from './escape';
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
  // Earlier versions kept the reporter's full address; only the domain is needed.
  for (const e of escapes) {
    const d = domainOnly(e.reporterEmail);
    if (d !== e.reporterEmail) { e.reporterEmail = d; await rewriteEscape(e); }
  }
  const drafts: StoredDraft[] = [];
  for (const t of escapes.flatMap((e) => e.tasks)) {
    const d = await getDraft(t.key);
    if (d?.approvedById) { drafts.push(d); seen(d.approvedById, d.approvedAt ?? d.draftedAt); }
  }
  const accounts = [...latest.entries()].map(([accountId, at]) => ({ accountId, updatedAt: new Date(at || Date.now()).toISOString() }));
  if (!accounts.length) return { reported: 0, closed: 0 };
  const updates = (await privacy.reportPersonalData(accounts)) ?? [];
  let closed = 0;
  for (const u of updates as { accountId: string; status: string }[]) {
    if (u.status === 'updated') {
      const r = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${u.accountId}`, { headers: { Accept: 'application/json' } });
      const name = r.status === 200 ? ((await r.json()) as { displayName?: string }).displayName : undefined;
      for (const d of drafts.filter((x) => x.approvedById === u.accountId)) await saveDraft({ ...d, approvedBy: name ?? 'a person' });
      continue;
    }
    if (u.status !== 'closed') continue;
    for (const d of drafts.filter((x) => x.approvedById === u.accountId)) await saveDraft({ ...d, approvedBy: 'a former user', approvedById: undefined });
    closed++;
    await sql.prepare('DELETE FROM activity WHERE actor = ?').bindParams(u.accountId).execute();
    for (const e of escapes) {
      if (e.eightD?.d6Implemented?.verifiedBy !== u.accountId) continue;
      e.eightD.d6Implemented.verifiedBy = undefined;
      await rewriteEscape(e);
    }
  }
  return { reported: accounts.length, closed };
}
