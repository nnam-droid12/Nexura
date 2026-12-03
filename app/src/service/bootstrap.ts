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
  if (steps.includes('olddelete')) { // TEMP
    const { default: api, route } = await import('@forge/api');
    for (const key of ['PLAT-33523', 'PLAT-33524', 'PLAT-33525']) {
      const g = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=creator`);
      const who = g.status === 200 ? ((await g.json()) as { fields?: { creator?: { displayName?: string } } }).fields?.creator?.displayName : undefined;
      if (who !== 'nexura-probe') { console.log(`[nexura] olddelete ${key}: skipped (${g.status}, ${who})`); continue; }
      const d = await api.asApp().requestJira(route`/rest/api/3/issue/${key}`, { method: 'DELETE' });
      const after = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=key`);
      console.log(`[nexura] olddelete ${key}: ${d.status}, now ${after.status}`);
    }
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
