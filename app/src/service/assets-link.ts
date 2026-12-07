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
  if (who === 'user') { const g = (await globalFieldsNamed(FIELD_NAME)).find((f) => f.custom === CMDB_FIELD_TYPE); if (g) return g; }
  const r = await req(who).requestJira(route`/rest/api/3/field`, { headers: { Accept: 'application/json' } });
  if (r.status !== 200) return null;
  const named = ((await r.json()) as { id: string; name: string; schema?: { custom?: string } }[]).filter((x) => x.name.trim().toLowerCase() === FIELD_NAME.toLowerCase());
  console.log(`[nexura] assets fields named ${FIELD_NAME}: ${JSON.stringify(named.map((x) => ({ id: x.id, custom: x.schema?.custom })))}`);
  const f = named.find((x) => x.schema?.custom === CMDB_FIELD_TYPE) ?? named.find((x) => /cmdb|assets/i.test(x.schema?.custom ?? '')) ?? named[0];
  return f ? { id: f.id, name: f.name } : null;
}

/** Every screen a project's work items use (create, edit, view), found through its screen schemes. */
async function projectScreens(projectKey: string): Promise<{ id: number; name: string }[]> {
  const get = async <T,>(r: ReturnType<typeof route>) => {
    const x = await api.asUser().requestJira(r, { headers: { Accept: 'application/json' } });
    const text = await x.text();
    console.log(`[nexura] screens ${projectKey} ${r.value} -> ${x.status} ${text.slice(0, 300)}`);
    return x.status === 200 ? (JSON.parse(text) as T) : null;
  };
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

async function lotObjects(who: Who, lotNos: string[]): Promise<{ ws: string; objs: { id: string; label: string; url?: string }[] } | { error: string }> {
  const w = await assetsWorkspaceId(who);
  if (!w.workspaceId) return { error: `Assets is not available (${w.status}).` };
  const list = await assetsCall(who, w.workspaceId, 'objectschema/list');
  const schema = ((list.json as { values?: { id: string; objectSchemaKey: string }[] })?.values ?? []).find((s) => s.objectSchemaKey === SCHEMA.key);
  if (!schema) return { error: `The ${SCHEMA.name} Assets schema is not there yet: publish the register to Assets first (Nexura settings).` };
  const labels = lotNos.map((l) => `"${l.replace(/"/g, '\\"')}"`).join(', ');
  const r = await assetsCall(who, w.workspaceId, `object/aql?maxResults=${Math.min(50, lotNos.length + 5)}`, { method: 'POST', body: { qlQuery: `objectSchemaId = ${schema.id} AND objectType = "Production Lot" AND Name IN (${labels})` } });
  if (r.status >= 300) return { error: `Assets search failed (${r.status}).` };
  const objs = ((r.json as { values?: { id: string; label: string; _links?: { self?: string } }[] })?.values ?? []).map((o) => ({ id: String(o.id), label: o.label, url: o._links?.self }));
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

/** Site-wide custom fields with this name (field/search sees fields the plain list hides). */
async function globalFieldsNamed(name: string): Promise<{ id: string; name: string; custom?: string }[]> {
  const r = await api.asUser().requestJira(route`/rest/api/3/field/search?type=custom&query=${name}&maxResults=50`, { headers: { Accept: 'application/json' } });
  if (r.status !== 200) return [];
  const j = (await r.json()) as { values?: { id: string; name: string; schema?: { custom?: string } }[] };
  return (j.values ?? []).filter((f) => f.name.trim().toLowerCase() === name.toLowerCase()).map((f) => ({ id: f.id, name: f.name, custom: f.schema?.custom }));
}

const TEAM_MANAGED_STEPS = (p: string) =>
  `${p} is a team-managed space, so its fields are set inside the space: open ${p} → Space settings → Work types → the type your complaints use (e.g. "Emailed request" / Task) → from the field list on the right drag "Assets" into the Context fields → name it "${FIELD_NAME}" → in its configuration choose the object schema "${SCHEMA.name}", set the filter to objectType = "Production Lot", allow multiple objects → Save changes. Then press "Link the lots now".`;

/**
 * Admin, from Nexura settings: make sure complaints have an Assets field for their suspect lots.
 * Company-managed spaces: create the site field and add it to the space's screens.
 * Team-managed spaces: fields live in the space, so give the steps, and remove any site-wide
 * "Suspect lots" field Nexura created that the space cannot use.
 */
export async function createAssetsField(projects: string[]): Promise<{ fieldId: string; created: boolean; screens: string[]; next: string }> {
  const styles: Record<string, string> = {};
  for (const p of projects) {
    const r = await api.asUser().requestJira(route`/rest/api/3/project/${p}`, { headers: { Accept: 'application/json' } });
    styles[p] = r.status === 200 ? ((await r.json()) as { style?: string }).style ?? 'classic' : 'unknown';
  }
  const team = projects.filter((p) => styles[p] === 'next-gen');
  const company = projects.filter((p) => styles[p] === 'classic');
  const existing = await globalFieldsNamed(FIELD_NAME);
  console.log(`[nexura] assets field: styles ${JSON.stringify(styles)}, site fields ${JSON.stringify(existing)}`);

  if (!company.length) {
    const removed: string[] = [];
    for (const f of existing.filter((x) => x.custom === CMDB_FIELD_TYPE)) {
      const d = await api.asUser().requestJira(route`/rest/api/3/field/${f.id}`, { method: 'DELETE' });
      if (d.status < 300) removed.push(f.id);
    }
    return { fieldId: '', created: false, screens: [], next: `${removed.length ? `Removed ${removed.length} unused site field(s) (${removed.join(', ')}). ` : ''}${team.map(TEAM_MANAGED_STEPS).join(' ')}` };
  }

  let field: { id: string; name: string } | undefined = existing.find((f) => f.custom === CMDB_FIELD_TYPE) ?? existing[0];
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
  for (const p of company) {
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
    next: [`In Jira settings → Work items → Custom fields, open "${FIELD_NAME}" → Contexts and default value → Edit Assets object/s field configuration: choose the object schema "${SCHEMA.name}" and set the filter scope to objectType = "Production Lot". Save.`, ...team.map(TEAM_MANAGED_STEPS)].join(' '),
  };
}

/** Links to the suspect lots' own Assets pages (object details and graph). */
export async function lotLinks(lotNos: string[]): Promise<{ lots: { lot: string; url: string }[]; reason?: string }> {
  if (!lotNos.length) return { lots: [] };
  for (const who of ['app', 'user'] as const) {
    try {
      const found = await lotObjects(who, lotNos);
      if ('error' in found) { if (who === 'user') return { lots: [], reason: found.error }; continue; }
      if (found.objs.length) return { lots: found.objs.filter((o) => o.url).map((o) => ({ lot: o.label, url: o.url! })) };
    } catch (e) { if (who === 'user') return { lots: [], reason: e instanceof Error ? e.message : String(e) }; }
  }
  return { lots: [], reason: 'the lots are not in Assets yet' };
}
