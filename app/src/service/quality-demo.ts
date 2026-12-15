/**
 * One-click demo world for quality escapes: Kelbrook Pressings Ltd (fictional supplier) with
 * customers Halden Motor Works and Arkvale Trucks (fictional). Loads the register into the
 * SQL mirror and publishes it to Assets. The complaint itself arrives the real way: an email
 * to the service project (or "Create sample complaint" for a quick try).
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { DEMO_COMPLAINT, demoWorld } from '@nexura/core';
import { countEntities, deleteEntitiesBySource, deleteEscapes, saveEscape, upsertEntities, type EscapeRecord } from '../db/quality';
import { getSettings, saveSettings } from '../settings';
import { DEMO_SUPPLIER } from '@nexura/core';
import { publishPhase, type Phase, type PublishResult } from './assets-sync';
import { ensureSchema } from './schema-guard';

const KEY = 'nexura:quality-demo';

export interface QualityDemoState { loadedAt: string; serviceProject: string; counts: Record<string, number>; assets?: { objects: number; schemaKey: string; schemaUrlPath: string; problems: string[] } | { error: string }; sampleKey?: string }

export async function qualityDemoState(): Promise<QualityDemoState | null> {
  return ((await kvs.get(KEY)) as QualityDemoState | undefined) ?? null;
}

export async function loadQualityDemo(args: { serviceProject: string }): Promise<QualityDemoState> {
  await ensureSchema();
  const w = demoWorld(new Date());
  await upsertEntities('customer', w.customers, 'demo');
  await upsertEntities('part', w.parts, 'demo');
  await upsertEntities('lot', w.lots, 'demo');
  await upsertEntities('shipment', w.shipments, 'demo');
  await upsertEntities('stock', w.stock, 'demo');
  // Earlier escapes (history): what makes recurrence and the scorecard real. Replace any previous demo history.
  await deleteEscapes({ demo: true });
  for (const e of w.escapes) {
    const rec: EscapeRecord = { escape: { ...e, issueKey: e.id }, stage: e.closedAt ? 'closed' : e.interimAt ? 'interim_sent' : 'contained', text: '', tasks: [], eightD: {}, sorts: [], alerts: [], questions: [], demo: true };
    await saveEscape(rec, null);
  }
  const s = await getSettings();
  const project = args.serviceProject.toUpperCase();
  await saveSettings({ ...s, quality: { ...s.quality, projects: [...new Set([...s.quality.projects, project])], timeZone: w.calendar.timeZone, holidays: w.calendar.holidays, supplierName: s.quality.supplierName || DEMO_SUPPLIER } });

  const state: QualityDemoState = { loadedAt: new Date().toISOString(), serviceProject: project, counts: await countEntities() };
  await kvs.set(KEY, state);
  return state;
}

/** Publish one phase of the demo register to Assets; records the outcome on the demo state. */
export async function publishDemoPhase(phase: Phase, who: 'user' | 'app' = 'user'): Promise<PublishResult> {
  const st = await qualityDemoState();
  const w = demoWorld(st ? new Date(st.loadedAt) : new Date());
  const r = await publishPhase(phase, w, who);
  if (st) {
    const prev = st.assets && 'objects' in st.assets ? st.assets : { objects: 0, problems: [] as string[] };
    await kvs.set(KEY, { ...st, assets: { objects: (phase === 'model' ? 0 : prev.objects) + r.objects, schemaKey: r.schemaKey, schemaUrlPath: r.schemaUrlPath, problems: [...(phase === 'model' ? [] : prev.problems), ...r.log.filter((l) => /failed|Could not/.test(l))].slice(0, 12) } });
  }
  return r;
}

/** Move the demo's lots, trucks and stock to "as of now". Complaints already analysed stay as they are. */
export async function refreshDemoDates(): Promise<QualityDemoState> {
  const st = await qualityDemoState();
  if (!st) throw new Error('Load the demo world first.');
  await ensureSchema();
  const w = demoWorld(new Date());
  await upsertEntities('lot', w.lots, 'demo');
  await upsertEntities('shipment', w.shipments, 'demo');
  await upsertEntities('stock', w.stock, 'demo');
  const next: QualityDemoState = { ...st, loadedAt: new Date().toISOString() };
  await kvs.set(KEY, next);
  return next;
}

/** Raise the sample complaint as a request in the service project (as the signed-in admin). */
export async function createSampleComplaint(who: 'user' | 'app' = 'user'): Promise<{ key: string }> {
  const as = () => (who === 'app' ? api.asApp() : api.asUser());
  const st = await qualityDemoState();
  if (!st) throw new Error('Load the demo world first.');
  // The demo's trucks, lots and stock are dated relative to when the world was loaded. Re-date them
  // to now, so a sample created days later tells the same story (the truck on the road, a tight line).
  if (Date.now() - Date.parse(st.loadedAt) > 3_600_000) st.loadedAt = (await refreshDemoDates()).loadedAt;
  const desks = await as().requestJira(route`/rest/servicedeskapi/servicedesk?limit=100`, { headers: { Accept: 'application/json' } });
  const desk = ((await desks.json()) as { values?: { id: string; projectKey: string }[] }).values?.find((d) => d.projectKey === st.serviceProject);
  if (!desk) throw new Error(`${st.serviceProject} is not a service project.`);
  const types = await as().requestJira(route`/rest/servicedeskapi/servicedesk/${desk.id}/requesttype?limit=50`, { headers: { Accept: 'application/json' } });
  const list = ((await types.json()) as { values?: { id: string; name: string }[] }).values ?? [];
  const rt = list.find((t) => /complaint|quality|problem|issue|report/i.test(t.name)) ?? list.find((t) => /email|question|general/i.test(t.name)) ?? list[0];
  if (!rt) throw new Error('No request type found in the service project.');
  const res = await as().requestJira(route`/rest/servicedeskapi/request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ serviceDeskId: desk.id, requestTypeId: rt.id, requestFieldValues: { summary: DEMO_COMPLAINT.subject, description: DEMO_COMPLAINT.body } }),
  });
  if (res.status >= 300) throw new Error(`Could not create the request (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const key = ((await res.json()) as { issueKey: string }).issueKey;
  await kvs.set(KEY, { ...st, sampleKey: key });
  return { key };
}

export async function removeQualityDemo(): Promise<{ escapes: number }> {
  await ensureSchema();
  await deleteEntitiesBySource('demo');
  const st = await qualityDemoState();
  const n = await deleteEscapes({ demo: true, issueKeys: st?.sampleKey ? [st.sampleKey] : [] });
  await kvs.delete(KEY);
  return { escapes: n };
}

/** Service projects the admin can choose as the place customer complaints arrive. */
export async function serviceProjects(): Promise<{ key: string; name: string }[]> {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=100&orderBy=name&typeKey=service_desk`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return [];
  return (((await res.json()) as { values?: { key: string; name: string }[] }).values ?? []).map((p) => ({ key: p.key, name: p.name }));
}
