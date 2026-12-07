/**
 * Puts the suspect lots on the complaint as real Assets objects, so Jira's own Assets field
 * opens the object graph: coil → lots → shipments → customer plants, with this complaint under
 * "Linked work items" of each lot.
 *
 * Needs an Assets objects field on the complaint's screen ("Suspect lots"). An admin creates it
 * from Nexura settings (createAssetsField); Nexura fills it after each analysis.
 */
import api, { route } from '@forge/api';
import { assetsCall, assetsWorkspaceId } from '../adapters/assets';
import { SCHEMA } from './assets-sync';

export const CMDB_FIELD_TYPE = 'com.atlassian.jira.plugins.cmdb:cmdb-object-cftype';
const CMDB_SEARCHER = 'com.atlassian.jira.plugins.cmdb:cmdb-object-searcher';
export const FIELD_NAME = 'Suspect lots';
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };
type Who = 'app' | 'user';
const req = (who: Who) => (who === 'app' ? api.asApp() : api.asUser());

/** The Assets objects field on this issue's edit screen, preferring one about lots. */
async function assetsFieldOn(issueKey: string, who: Who): Promise<{ id: string; name: string } | null> {
  const res = await req(who).requestJira(route`/rest/api/3/issue/${issueKey}/editmeta`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return null;
  const fields = ((await res.json()) as { fields?: Record<string, { name: string; schema?: { custom?: string } }> }).fields ?? {};
  const hits = Object.entries(fields).filter(([, f]) => f.schema?.custom === CMDB_FIELD_TYPE).map(([id, f]) => ({ id, name: f.name }));
  return hits.find((f) => /lot/i.test(f.name)) ?? hits[0] ?? null;
}

async function assetsFieldByName(who: Who): Promise<{ id: string; name: string } | null> {
  const r = await req(who).requestJira(route`/rest/api/3/field`, { headers: { Accept: 'application/json' } });
  if (r.status !== 200) return null;
  const f = ((await r.json()) as { id: string; name: string; schema?: { custom?: string } }[]).find((x) => x.name === FIELD_NAME && x.schema?.custom === CMDB_FIELD_TYPE);
  return f ? { id: f.id, name: f.name } : null;
}

/** Every screen a project's work items use (create, edit, view), found through its screen schemes. */
async function projectScreens(projectKey: string): Promise<{ id: number; name: string }[]> {
  const get = async <T,>(r: ReturnType<typeof route>) => { const x = await api.asUser().requestJira(r, { headers: { Accept: 'application/json' } }); return x.status === 200 ? ((await x.json()) as T) : null; };
  const proj = await get<{ id: string }>(route`/rest/api/3/project/${projectKey}`);
  if (!proj) return [];
  const itss = await get<{ values?: { issueTypeScreenScheme: { id: string } }[] }>(route`/rest/api/3/issuetypescreenscheme/project?projectId=${proj.id}`);
  const itssId = itss?.values?.[0]?.issueTypeScreenScheme.id;
  if (!itssId) return [];
  const map = await get<{ values?: { screenSchemeId: string }[] }>(route`/rest/api/3/issuetypescreenscheme/mapping?issueTypeScreenSchemeId=${itssId}&maxResults=100`);
  const ssIds = [...new Set((map?.values ?? []).map((v) => v.screenSchemeId))];
  const ids = new Set<number>();
  for (const ss of ssIds) {
    const sch = await get<{ values?: { screens?: Record<string, number> }[] }>(route`/rest/api/3/screenscheme?id=${ss}`);
    for (const v of sch?.values ?? []) for (const id of Object.values(v.screens ?? {})) ids.add(Number(id));
  }
  return [...ids].map((id) => ({ id, name: `screen ${id}` }));
}

async function lotObjects(who: Who, lotNos: string[]): Promise<{ ws: string; objs: { id: string; label: string }[] } | { error: string }> {
  const w = await assetsWorkspaceId(who);
  if (!w.workspaceId) return { error: `Assets is not available (${w.status}).` };
  const list = await assetsCall(who, w.workspaceId, 'objectschema/list');
  const schema = ((list.json as { values?: { id: string; objectSchemaKey: string }[] })?.values ?? []).find((s) => s.objectSchemaKey === SCHEMA.key);
  if (!schema) return { error: `The ${SCHEMA.name} Assets schema is not there yet: publish the register to Assets first (Nexura settings).` };
  const labels = lotNos.map((l) => `"${l.replace(/"/g, '\\"')}"`).join(', ');
  const r = await assetsCall(who, w.workspaceId, `object/aql?maxResults=${Math.min(50, lotNos.length + 5)}`, { method: 'POST', body: { qlQuery: `objectSchemaId = ${schema.id} AND objectType = "Production Lot" AND Name IN (${labels})` } });
  if (r.status >= 300) return { error: `Assets search failed (${r.status}).` };
  const objs = ((r.json as { values?: { id: string; label: string }[] })?.values ?? []).map((o) => ({ id: String(o.id), label: o.label }));
  return { ws: w.workspaceId, objs };
}

/** Fill the complaint's Assets field with its suspect lots. Quietly does nothing when there is no field. */
export async function linkLotsToComplaint(issueKey: string, lotNos: string[], who: Who = 'app'): Promise<{ linked: string[]; field?: string; reason?: string }> {
  if (!lotNos.length) return { linked: [], reason: 'no lots' };
  const field = (await assetsFieldOn(issueKey, who)) ?? (await assetsFieldByName(who));
  if (!field) return { linked: [], reason: `there is no "${FIELD_NAME}" Assets field yet: press "Create the Assets field" first` };
  const found = await lotObjects(who, lotNos);
  if ('error' in found) return { linked: [], field: field.name, reason: found.error };
  if (!found.objs.length) return { linked: [], field: field.name, reason: 'the lots are not in Assets yet' };
  const value = found.objs.map((o) => ({ workspaceId: found.ws, id: `${found.ws}:${o.id}`, objectId: o.id }));
  const r = await req(who).requestJira(route`/rest/api/3/issue/${issueKey}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ fields: { [field.id]: value } }) });
  if (r.status >= 300) return { linked: [], field: field.name, reason: `Jira refused the Assets field (${r.status}): ${(await r.text()).slice(0, 200)}` };
  return { linked: found.objs.map((o) => o.label), field: field.name };
}

/**
 * Admin, from Nexura settings: create the "Suspect lots" Assets field and put it on the screens of
 * the complaint spaces. The field's Assets scope (schema and object type) is then set once in Jira.
 */
export async function createAssetsField(projects: string[]): Promise<{ fieldId: string; created: boolean; screens: string[]; next: string }> {
  const all = await api.asUser().requestJira(route`/rest/api/3/field`, { headers: { Accept: 'application/json' } });
  const fields = all.status === 200 ? ((await all.json()) as { id: string; name: string; schema?: { custom?: string } }[]) : [];
  let field = fields.find((f) => f.name === FIELD_NAME && f.schema?.custom === CMDB_FIELD_TYPE);
  let created = false;
  if (!field) {
    const r = await api.asUser().requestJira(route`/rest/api/3/field`, {
      method: 'POST', headers: JSON_HEADERS,
      body: JSON.stringify({ name: FIELD_NAME, description: 'Suspect production lots (Assets), filled in by Nexura.', type: CMDB_FIELD_TYPE, searcherKey: CMDB_SEARCHER }),
    });
    if (r.status >= 300) throw new Error(`Jira did not create the field (${r.status}): ${(await r.text()).slice(0, 200)}. You need to be a Jira admin.`);
    field = (await r.json()) as { id: string; name: string };
    created = true;
  }
  const screens: string[] = [];
  for (const p of projects) {
    for (const sc of await projectScreens(p)) {
      const tabs = await api.asUser().requestJira(route`/rest/api/3/screens/${sc.id}/tabs`, { headers: { Accept: 'application/json' } });
      const tab = tabs.status === 200 ? ((await tabs.json()) as { id: number }[])[0] : undefined;
      if (!tab) continue;
      const add = await api.asUser().requestJira(route`/rest/api/3/screens/${sc.id}/tabs/${tab.id}/fields`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ fieldId: field.id }) });
      if (add.status < 300 || add.status === 400) screens.push(`${p} ${sc.name}`);
    }
  }
  return {
    fieldId: field.id, created, screens,
    next: `In Jira settings → Work items → Custom fields, open "${FIELD_NAME}" → Contexts and default value → Edit Assets object/s field configuration: choose the object schema "${SCHEMA.name}" and set the filter scope to objectType = "Production Lot". Save.`,
  };
}
