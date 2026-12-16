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
  // `KCQ:selftest` runs the reply loop, skip ahead and the closure letter on a fresh sample complaint.
  if (steps.includes('selftest')) {
    const log: Record<string, unknown> = {};
    try {
      const { key } = await createSampleComplaint('app');
      log.sample = key;
      log.analyse = await analyseComplaint(key, { force: true });
      const esc = await import('./escape');
      const cur0 = await esc.currentAnalysis(key);
      log.start = { lineStop: cur0?.analysis.lineStop?.state, questions: cur0?.analysis.questions.length, tasks: cur0?.record.tasks.length };
      log.skip = await esc.skipAhead(key, 4, 'selftest');
      log.reply = await esc.applyCustomerReply(key, 'Update from Sunderland: after a delivery from your other plant we now have 2 days left. Usage is unchanged.', new Date().toISOString());
      log.noFigures = await esc.applyCustomerReply(key, 'Thanks, the sort crew has arrived on site.', new Date().toISOString());
      await esc.markMilestone(key, 'containment', 'selftest');
      const { save8D } = await import('./eightd');
      const g = await save8D(key, {
        d1Team: ['Quality engineer', 'Production supervisor'],
        d3Containment: { verifiedAt: new Date().toISOString() },
        d4RootCause: { occurrence: 'Coil C-88213 was below the minimum elongation for the bend radius.', escape: 'Incoming inspection did not test elongation on this coil.', verified: true },
        d5Actions: 'Elongation test on every coil before release to the press line.',
        d6Implemented: { at: new Date().toISOString(), evidence: 'three clean lots since the change', verifiedEffective: true },
        d7Prevent: { pfmeaUpdated: true, controlPlanUpdated: true },
        sortsCsv: 'Sunderland Assembly, 7200, 52, L2610 L2611 L2612',
      }, 'selftest');
      log.gate = g.gate;
      const { transitionTo } = await import('./crew');
      log.resolvedTo = await transitionTo(key, (s) => s.category === 'done' && !/cancel|declin|won/i.test(s.name), false);
      log.closure = await esc.onComplaintResolved(key);
    } catch (e) { log.error = e instanceof Error ? e.message : String(e); }
    out.selftest = log;
    console.log(`[nexura] selftest: ${JSON.stringify(log)}`);
  }
  // `KCQ:refresh` re-dates the demo world. `KCQ:importtest` imports the example foundry, checks that
  // its complaint is analysed from the imported rows, and removes them again. Creates no tickets.
  // `KCQ:privacy` runs the weekly personal data report now and counts what is still stored in full.
  if (steps.includes('privacy')) {
    const { reportPersonalData } = await import('./privacy');
    const { listEscapes } = await import('../db/quality');
    const full = async () => (await listEscapes(5000)).filter((e) => e.reporterEmail && !e.reporterEmail.startsWith('@')).length;
    const before = await full();
    out.privacy = { ...(await reportPersonalData()), fullAddresses: { before, after: await full() } };
  }
  if (steps.includes('refresh')) {
    const { refreshDemoDates } = await import('./quality-demo');
    out.refresh = (await refreshDemoDates()).loadedAt;
  }
  if (steps.includes('importtest')) {
    const log: Record<string, unknown> = {};
    const reg = await import('./register');
    const core = await import('@nexura/core');
    const { getSettings } = await import('../settings');
    const { loadWorld } = await import('../db/quality');
    const { worldConfig } = await import('./escape');
    try {
      if (Object.keys((await reg.registerStatus()).imported).length) throw new Error('an imported register is present; not touching it');
      const files = core.exampleRegisterCsv().map((f) => ({ name: f.name, data: Buffer.from(f.text, 'utf8').toString('base64') }));
      const bad = await reg.runImport({ files: files.slice(2), save: true, replace: true, dateOrder: 'dmy', by: 'selftest' });
      log.withoutPartsAndCustomers = { ok: bad.ok, saved: bad.saved, problems: bad.problemCount, first: bad.problems[0] };
      const t0 = Date.now();
      const good = await reg.runImport({ files, save: true, replace: true, dateOrder: 'dmy', by: 'selftest' });
      log.import = { ok: good.ok, saved: good.saved, counts: good.counts, ms: Date.now() - t0 };
      await reg.runImport({ files, save: true, replace: true, dateOrder: 'dmy', by: 'selftest' });
      log.afterSecondImport = (await reg.registerStatus()).imported;
      const world = await loadWorld(worldConfig((await getSettings()).quality));
      const a = core.analyzeEscape({ id: 'T', text: `${core.EXAMPLE_COMPLAINT.subject}\n${core.EXAMPLE_COMPLAINT.body}`, reportedAt: new Date().toISOString(), now: new Date(), world });
      log.analysis = { customer: a.escape?.customerId, part: a.escape?.partNo, defect: a.escape?.defect, suspects: a.exposure?.suspects.map((x) => x.lot.lotNo), totals: a.exposure?.totals, lineStop: a.lineStop?.state, actions: a.actions.length };
      await reg.removeImported('selftest');
      log.afterRemove = (await reg.registerStatus()).imported;
    } catch (e) { log.error = e instanceof Error ? e.message : String(e); }
    out.importtest = log;
    console.log(`[nexura] importtest: ${JSON.stringify(log)}`);
  }
  // `KCQ:acktest`: the customer reply is a task the agent can draft. Deletes only what it created.
  if (steps.includes('acktest')) {
    const log: Record<string, unknown> = {};
    const { default: api, route } = await import('@forge/api');
    const prev = await qualityDemoState();
    const made: string[] = [];
    try {
      const { key } = await createSampleComplaint('app');
      made.push(key);
      await analyseComplaint(key, { force: true });
      const { getEscapeByIssue } = await import('../db/quality');
      const rec = await getEscapeByIssue(key);
      made.push(...(rec?.tasks ?? []).map((t) => t.key));
      const ack = rec?.tasks.find((t) => t.actionKey.startsWith('ack:'));
      log.tasks = rec?.tasks.length;
      log.ack = ack;
      if (ack) {
        const { submitDraft, crewTaskView } = await import('./crew');
        const bad = await submitDraft(ack.key, 'agent', 'We will replace 99,999 parts tomorrow.');
        log.inventedFigureRejected = !bad.ok;
        const r = await submitDraft(ack.key, 'agent');
        log.draft = r.ok ? { to: r.draft.to, channel: r.draft.channel, subject: r.draft.subject, body: r.draft.body } : r;
        log.panel = (await crewTaskView(ack.key))?.draft?.state;
        const st = await api.asApp().requestJira(route`/rest/api/3/issue/${ack.key}?fields=status,labels`, { headers: { Accept: 'application/json' } });
        const f = ((await st.json()) as { fields?: { status?: { name?: string }; labels?: string[] } }).fields;
        log.taskStatus = f?.status?.name; log.labels = f?.labels;
      }
    } catch (e) { log.error = e instanceof Error ? e.message : String(e); }
    const removed: string[] = [];
    for (const k of made.reverse()) {
      const d = await api.asApp().requestJira(route`/rest/api/3/issue/${k}?deleteSubtasks=true`, { method: 'DELETE' });
      removed.push(`${k}:${d.status}`);
    }
    const { deleteEscapes } = await import('../db/quality');
    if (made.length) await deleteEscapes({ issueKeys: made });
    const cur = await qualityDemoState();
    if (cur) await kvs.set('nexura:quality-demo', { ...cur, sampleKey: prev?.sampleKey });
    log.removed = removed;
    out.acktest = log;
    console.log(`[nexura] acktest: ${JSON.stringify(log)}`);
  }
  // `KCQ:cleanup=KCQ-31` deletes a self-test complaint and the containment tasks Nexura made for it.
  // Checked twice: the complaint must be reported by this app, and each task must carry its label.
  for (const step of steps.filter((x) => x.startsWith('cleanup='))) {
    const key = step.slice('cleanup='.length).toUpperCase();
    const { default: api, route } = await import('@forge/api');
    const J = { 'Content-Type': 'application/json', Accept: 'application/json' };
    const me = ((await (await api.asApp().requestJira(route`/rest/api/3/myself`, { headers: J })).json()) as { accountId?: string }).accountId;
    const ir = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=reporter,creator,summary`, { headers: J });
    const f = ir.status === 200 ? ((await ir.json()) as { fields?: { summary?: string; reporter?: { accountId?: string }; creator?: { accountId?: string } } }).fields : undefined;
    if (!key.startsWith(`${project}-`) || !f || !me || (f.creator?.accountId !== me && f.reporter?.accountId !== me)) {
      out[step] = { skipped: `not created by Nexura (status ${ir.status})`, summary: f?.summary };
    } else {
      const label = `nexura-escape-${key.toLowerCase()}`;
      const sr = await api.asApp().requestJira(route`/rest/api/3/search/jql`, { method: 'POST', headers: J, body: JSON.stringify({ jql: `labels = "${label}"`, fields: ['summary', 'labels'], maxResults: 100 }) });
      const tasks = (((await sr.json()) as { issues?: { key: string; fields: { labels?: string[] } }[] }).issues ?? []).filter((i) => i.fields.labels?.includes(label) && i.fields.labels.includes('nexura-containment'));
      const removed: string[] = [];
      for (const k of [...tasks.map((t) => t.key), key]) removed.push(`${k}:${(await api.asApp().requestJira(route`/rest/api/3/issue/${k}?deleteSubtasks=true`, { method: 'DELETE' })).status}`);
      const { deleteEscapes } = await import('../db/quality');
      out[step] = { removed, records: await deleteEscapes({ issueKeys: [key] }) };
    }
    console.log(`[nexura] ${step}: ${JSON.stringify(out[step])}`);
  }
  // `KCQ:mailcheck=KCQ-34` (reads only): would JSM email this request's customer? No addresses are logged.
  for (const step of steps.filter((x) => x.startsWith('mailcheck='))) {
    const key = step.slice('mailcheck='.length).toUpperCase();
    const { default: api, route } = await import('@forge/api');
    const H = { headers: { Accept: 'application/json' } };
    const ir = (await (await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=reporter,creator,status,comment`, H)).json()) as { fields?: { status?: { name?: string }; reporter?: { accountId?: string; accountType?: string }; creator?: { accountId?: string }; comment?: { comments?: { id: string; created: string; jsdPublic?: boolean; author?: { accountId?: string; accountType?: string } }[] } } };
    const rep = ir.fields?.reporter;
    const sd = await api.asApp().requestJira(route`/rest/servicedeskapi/request/${key}?expand=participant,requestType`, H);
    const sj = sd.status === 200 ? ((await sd.json()) as { requestType?: { name?: string }; participants?: { size?: number } }) : undefined;
    out[step] = {
      status: ir.fields?.status?.name, requestType: sj?.requestType?.name ?? `none (${sd.status})`, reporterType: rep?.accountType, participants: sj?.participants?.size,
      comments: (ir.fields?.comment?.comments ?? []).map((c) => ({ at: c.created, public: c.jsdPublic, by: c.author?.accountId === rep?.accountId ? 'reporter' : c.author?.accountType })),
    };
    console.log(`[nexura] ${step}: ${JSON.stringify(out[step])}`);
    const lk = await api.asApp().requestJira(route`/rest/servicedeskapi/request/${key}`, H);
    const web = lk.status === 200 ? ((await lk.json()) as { _links?: { web?: string } })._links?.web : `status ${lk.status}`;
    const pc = await api.asApp().requestJira(route`/rest/servicedeskapi/request/${key}/comment?public=true&internal=false&limit=50`, H);
    const pv = pc.status === 200 ? ((await pc.json()) as { values?: { body?: string; created?: { friendly?: string }; author?: { displayName?: string } }[] }).values : undefined;
    console.log(`[nexura] ${step} portal: ${web} comments: ${JSON.stringify((pv ?? []).map((c) => [c.created?.friendly, c.author?.displayName, (c.body ?? '').slice(0, 60)]))} (${pc.status})`);
  }
  // `KCQ:workflow` reads the project's workflows (changes nothing) and logs each transition's rules.
  if (steps.includes('workflow')) {
    const { default: api, route } = await import('@forge/api');
    const pr = await api.asApp().requestJira(route`/rest/api/3/project/${project}`, { headers: { Accept: 'application/json' } });
    const pj = (await pr.json()) as { id?: string; issueTypes?: { id: string; name: string }[] };
    const r = await api.asApp().requestJira(route`/rest/api/3/workflows`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ projectAndIssueTypes: (pj.issueTypes ?? []).map((t) => ({ projectId: pj.id, issueTypeId: t.id })) }),
    });
    const text = await r.text();
    if (r.status !== 200) console.warn(`[nexura] workflow: ${r.status} ${text.slice(0, 400)}`);
    else {
      const j = JSON.parse(text) as { statuses?: { statusReference?: string; name: string; statusCategory?: string }[]; workflows?: { id: string; name: string; transitions?: { id: string; name: string; type: string; toStatusReference?: string; validators?: { ruleKey: string; parameters?: unknown }[] }[] }[] };
      console.log(`[nexura] workflow types: ${(pj.issueTypes ?? []).map((t) => t.name).join(', ')}`);
      for (const w of j.workflows ?? []) {
        const to = (ref?: string) => { const st = j.statuses?.find((x) => x.statusReference === ref); return `${st?.name}/${st?.statusCategory}`; };
        console.log(`[nexura] workflow "${w.name}": ${(w.transitions ?? []).map((t) => `${t.id} ${t.name} -> ${to(t.toStatusReference)} [${(t.validators ?? []).map((v) => `${v.ruleKey} ${JSON.stringify(v.parameters ?? {}).slice(0, 160)}`).join('; ')}]`).join(' | ')}`);
      }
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
