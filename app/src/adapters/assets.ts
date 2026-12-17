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
