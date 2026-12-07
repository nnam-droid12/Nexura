/**
 * Operator bootstrap without a web trigger (keeps Runs on Atlassian eligibility):
 * set the Forge environment variable NEXURA_BOOTSTRAP (e.g. `KCQ` or `KCQ:load,assets,sample`)
 * with `forge variables set`, redeploy, and the 5-minute trigger runs the steps once, as the app.
 * Results go to the logs (`forge logs`) and to KVS.
 */
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import { PHASES } from './assets-sync';
import { createSampleComplaint, loadQualityDemo, publishDemoPhase, qualityDemoState } from './quality-demo';
import { analyseComplaint } from './escape';

const teammate = new Queue({ key: 'nexura-teammate' });
const doneKey = (spec: string) => `nexura:bootstrap:${spec.replace(/[^A-Za-z0-9_-]/g, '_')}`;

export function parseSpec(spec: string): { project: string; steps: string[] } {
  const [project, steps] = spec.split(':');
  return { project: (project ?? '').trim().toUpperCase(), steps: (steps ? steps.split(',') : ['load', 'assets', 'sample']).map((s) => s.trim()).filter(Boolean) };
}

/** Called by the 5-minute trigger: enqueue the bootstrap once per distinct spec. */
export async function maybeBootstrap(): Promise<void> {
  const spec = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.NEXURA_BOOTSTRAP?.trim();
  if (!spec) return;
  const key = doneKey(spec);
  if (await kvs.get(key)) return;
  await kvs.set(key, { state: 'queued', at: new Date().toISOString() });
  await teammate.push({ body: { kind: 'bootstrap', spec } });
  console.log(`[nexura] bootstrap queued: ${spec}`);
}

export async function runBootstrap(spec: string): Promise<void> {
  const { project, steps } = parseSpec(spec);
  const out: Record<string, unknown> = {};
  if (!project) { console.warn('[nexura] bootstrap: no project in spec'); return; }
  if (steps.includes('load')) {
    const st = await loadQualityDemo({ serviceProject: project });
    out.load = st.counts;
    console.log(`[nexura] bootstrap load: ${JSON.stringify(st.counts)} watching ${project}`);
  }
  if (steps.includes('assets')) {
    for (const ph of PHASES) {
      try {
        const r = await publishDemoPhase(ph, 'app');
        out[`assets.${ph}`] = { objects: r.objects, problems: r.log.filter((l) => /failed|Could not/.test(l)).slice(0, 5) };
        console.log(`[nexura] bootstrap assets ${ph}: ${r.objects} objects; ${r.log.slice(0, 6).join(' | ')}`);
      } catch (e) {
        out[`assets.${ph}`] = { error: e instanceof Error ? e.message : String(e) };
        console.warn(`[nexura] bootstrap assets ${ph} failed: ${e instanceof Error ? e.message : String(e)}`);
        break;
      }
    }
  }
  if (steps.includes('sample')) {
    try {
      const r = await createSampleComplaint('app');
      out.sample = r.key;
      console.log(`[nexura] bootstrap sample complaint: ${r.key}`);
    } catch (e) {
      out.sample = { error: e instanceof Error ? e.message : String(e) };
      console.warn(`[nexura] bootstrap sample failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (steps.includes('analyse')) {
    const key = (await qualityDemoState())?.sampleKey;
    if (key) {
      const r = await analyseComplaint(key, { force: true });
      out.analyse = { key, ...r };
      console.log(`[nexura] bootstrap analyse ${key}: ${JSON.stringify(r)}`);
    }
  }
  // `KCQ:inspection=QT` sets the space for photo inspections.
  for (const step of steps.filter((x) => x.startsWith('inspection='))) {
    const { saveSettings } = await import('../settings');
    const st = await saveSettings({ quality: { inspectionSpace: step.slice('inspection='.length) } as never });
    out[step] = st.quality.inspectionSpace;
    console.log(`[nexura] bootstrap photo inspection space: ${st.quality.inspectionSpace}`);
  }
  // `KCQ:actions=CB` puts containment tasks in an ordinary space, where agents can be assigned.
  for (const step of steps.filter((x) => x.startsWith('actions='))) {
    const { saveSettings } = await import('../settings');
    const st = await saveSettings({ quality: { actionsProject: step.slice('actions='.length) } as never });
    out[step] = st.quality.actionsProject;
    console.log(`[nexura] bootstrap containment task space: ${st.quality.actionsProject}`);
  }
  if (steps.includes('spaces')) {
    const { default: api, route } = await import('@forge/api');
    const r = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?limit=50`, { headers: { Accept: 'application/json' } });
    const j = r.status === 200 ? ((await r.json()) as { results?: { key: string; name: string; type: string }[] }).results ?? [] : [];
    out.spaces = { status: r.status, spaces: j.map((x) => `${x.key}:${x.name}:${x.type}`) };
  }
  // `KCQ:make-space=KQ` creates the Confluence space for the 8D reports when it is missing.
  for (const step of steps.filter((x) => x.startsWith('make-space='))) {
    const { default: api, route } = await import('@forge/api');
    const key = step.slice('make-space='.length).toUpperCase();
    const have = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?keys=${key}`, { headers: { Accept: 'application/json' } });
    const exists = have.status === 200 && (((await have.json()) as { results?: unknown[] }).results ?? []).length > 0;
    if (exists) { out[step] = 'exists'; continue; }
    const r = await api.asApp().requestConfluence(route`/wiki/rest/api/space`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ key, name: 'Kelbrook Quality', description: { plain: { value: '8D reports for customer quality escapes, kept up to date by Nexura.', representation: 'plain' } } }),
    });
    out[step] = { status: r.status, body: (await r.text()).slice(0, 200) };
  }
  // `KCQ:report=KCQ-21` publishes the living 8D page as the app.
  for (const step of steps.filter((x) => x.startsWith('report='))) {
    try {
      const { publishReport } = await import('./report');
      const r = await publishReport(step.slice('report='.length).toUpperCase(), 'app');
      out[step] = r.url;
    } catch (e) { out[step] = { error: e instanceof Error ? e.message : String(e) }; }
  }
  // `KCQ:confluence=QUAL` sets the space for the living 8D reports.
  for (const step of steps.filter((x) => x.startsWith('confluence='))) {
    const { saveSettings } = await import('../settings');
    const st = await saveSettings({ quality: { confluenceSpace: step.slice('confluence='.length) } as never });
    out[step] = st.quality.confluenceSpace;
  }
  // Named tickets: `KCQ:analyse=KCQ-1,analyse=KCQ-11`. Only tickets in the spec's own project.
  for (const step of steps.filter((x) => x.startsWith('analyse='))) {
    const key = step.slice('analyse='.length).toUpperCase();
    if (!key.startsWith(`${project}-`)) continue;
    try {
      const r = await analyseComplaint(key, { force: true });
      out[step] = r;
      console.log(`[nexura] bootstrap analyse ${key}: ${JSON.stringify(r)}`);
    } catch (e) {
      out[step] = { error: e instanceof Error ? e.message : String(e) };
      console.warn(`[nexura] bootstrap analyse ${key} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await kvs.set(doneKey(spec), { state: 'done', at: new Date().toISOString(), out });
  console.log(`[nexura] bootstrap done: ${JSON.stringify(out).slice(0, 1500)}`);
}
