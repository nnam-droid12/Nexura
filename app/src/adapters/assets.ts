/**
 * Jira Service Management Assets adapter.
 * Assets needs two things: manifest scopes (API access) AND, for asApp calls, an Assets role
 * granted to the app on each schema by an Assets admin (Schema configuration → Roles → Apps).
 * asUser calls use the signed-in admin's own Assets permissions.
 */
import api, { assumeTrustedRoute, route } from '@forge/api';

type Who = 'app' | 'user';
const req = (who: Who) => (who === 'app' ? api.asApp() : api.asUser());

export async function assetsWorkspaceId(who: Who): Promise<{ status: number; workspaceId?: string; body?: string }> {
  const res = await req(who).requestJira(route`/rest/servicedeskapi/assets/workspace`, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  if (res.status !== 200) return { status: res.status, body: text.slice(0, 300) };
  const json = JSON.parse(text) as { values?: { workspaceId: string }[] };
  return { status: res.status, workspaceId: json.values?.[0]?.workspaceId };
}

export async function assetsCall(who: Who, workspaceId: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; json?: unknown; text?: string }> {
  // `path` is always an internal constant suffix (e.g. 'objectschema/list'); the workspace id is escaped by route``.
  const url = route`/jsm/assets/workspace/${workspaceId}/v1/${assumeTrustedRoute(path)}`;
  const res = await req(who).requestJira(url, {
    method: init.method ?? 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    redirect: 'manual',
  } as Parameters<ReturnType<typeof api.asApp>['requestJira']>[1]);
  const text = await res.text();
  try { return { status: res.status, json: text ? JSON.parse(text) : undefined }; } catch { return { status: res.status, text: text.slice(0, 300) }; }
}

/** Diagnostic: what this app can do with Assets on this site, as the app and as the signed-in admin. */
export async function probeAssets(opts: { tryWrite: boolean }): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const who of ['user', 'app'] as const) {
    const ws = await assetsWorkspaceId(who);
    out[`${who}.workspace`] = ws;
    if (!ws.workspaceId) continue;
    const list = await assetsCall(who, ws.workspaceId, 'objectschema/list');
    out[`${who}.schemas`] = { status: list.status, names: ((list.json as { values?: { name: string; objectSchemaKey: string }[] })?.values ?? []).map((s) => `${s.name} (${s.objectSchemaKey})`), text: list.text };
    if (opts.tryWrite && who === 'user') {
      const created = await assetsCall(who, ws.workspaceId, 'objectschema/create', { method: 'POST', body: { name: 'Nexura probe', objectSchemaKey: 'NXPROBE', description: 'Temporary schema created by the Nexura Assets check; deleted immediately.' } });
      out[`${who}.createSchema`] = { status: created.status, body: created.text ?? JSON.stringify(created.json ?? '').slice(0, 300) };
      const id = (created.json as { id?: string } | undefined)?.id;
      if (id) {
        const del = await assetsCall(who, ws.workspaceId, `objectschema/${encodeURIComponent(id)}`, { method: 'DELETE' });
        out[`${who}.deleteSchema`] = { status: del.status };
      }
    }
  }
  return out;
}
