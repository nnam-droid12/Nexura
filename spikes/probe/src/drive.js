// Web-trigger driver so the spikes can run headless from the CLI (as the app).
// Guarded by PROBE_SECRET (encrypted forge variable). Throwaway probe code.
import api, { route } from '@forge/api';
import { runProbe } from './index.js';

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(body, null, 2),
});

const jira = async (r, init) => {
  const res = await api.asApp().requestJira(r, init);
  const text = await res.text();
  let body; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
};

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

const STEPS = {
  async discover() {
    const projects = await jira(route`/rest/api/3/project/search?maxResults=50`);
    const list = (projects.body?.values ?? []).map((p) => ({ id: p.id, key: p.key, name: p.name, type: p.projectTypeKey, style: p.style }));
    const issues = await jira(route`/rest/api/3/search/jql?jql=${'order by created DESC'}&maxResults=10&fields=summary,project,issuetype,status,fixVersions,duedate,parent`);
    const versions = {};
    for (const p of list) {
      const v = await jira(route`/rest/api/3/project/${p.id}/versions`);
      if (Array.isArray(v.body) && v.body.length) versions[p.key] = v.body.map((x) => ({ id: x.id, name: x.name, releaseDate: x.releaseDate, released: x.released }));
    }
    return {
      projects: list,
      issues: (issues.body?.issues ?? []).map((i) => ({ key: i.key, summary: i.fields?.summary, type: i.fields?.issuetype?.name, status: i.fields?.status?.name, fixVersions: i.fields?.fixVersions?.map((f) => f.name), due: i.fields?.duedate, parent: i.fields?.parent?.key })),
      issuesStatus: issues.status,
      versions,
    };
  },
  async comment({ issue }) {
    return jira(route`/rest/api/3/issue/${issue}/comment`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: adf(`[Nexura probe ${new Date().toISOString()}] The export fix will be in the 3.2 release, and we'll send the SSO workaround by Friday.`) }),
    });
  },
  async editcomment({ issue, comment }) {
    return jira(route`/rest/api/3/issue/${issue}/comment/${comment}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: adf(`[Nexura probe edited ${new Date().toISOString()}] The export fix will be in the 3.3 release.`) }),
    });
  },
  async deletecomment({ issue, comment }) {
    return jira(route`/rest/api/3/issue/${issue}/comment/${comment}`, { method: 'DELETE' });
  },
  async fixversion({ issue, version }) {
    return jira(route`/rest/api/3/issue/${issue}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { fixVersions: [{ id: version }] } }),
    });
  },
  async duedate({ issue, date }) {
    return jira(route`/rest/api/3/issue/${issue}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { duedate: date } }),
    });
  },
  async transitions({ issue }) {
    const t = await jira(route`/rest/api/3/issue/${issue}/transitions`);
    return { status: t.status, transitions: t.body?.transitions?.map((x) => ({ id: x.id, name: x.name, to: x.to?.name, category: x.to?.statusCategory?.key })) };
  },
  async transition({ issue, transition }) {
    return jira(route`/rest/api/3/issue/${issue}/transitions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transition: { id: transition } }),
    });
  },
  async createversion({ project, name, date }) {
    return jira(route`/rest/api/3/version`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: Number(project), name, releaseDate: date }),
    });
  },
  async versiondate({ version, date }) {
    return jira(route`/rest/api/3/version/${version}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ releaseDate: date }),
    });
  },
  async release({ version }) {
    return jira(route`/rest/api/3/version/${version}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ released: true }),
    });
  },
  async createissue({ project, summary, type }) {
    return jira(route`/rest/api/3/issue`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { project: { key: project }, summary, issuetype: { name: type || 'Task' } } }),
    });
  },
  async link({ from, to }) {
    return jira(route`/rest/api/3/issueLink`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: { name: 'Relates' }, inwardIssue: { key: from }, outwardIssue: { key: to } }),
    });
  },
  async unlink({ from, to }) {
    const i = await jira(route`/rest/api/3/issue/${from}?fields=issuelinks`);
    const l = (i.body?.fields?.issuelinks ?? []).find((x) => (x.outwardIssue ?? x.inwardIssue)?.key === to);
    if (!l) return { status: 404, body: 'no link' };
    return jira(route`/rest/api/3/issueLink/${l.id}`, { method: 'DELETE' });
  },
  async getissue({ issue }) {
    const r = await jira(route`/rest/api/3/issue/${issue}?fields=summary,parent`);
    return { status: r.status, id: r.body?.id, key: r.body?.key, summary: r.body?.fields?.summary, parent: r.body?.fields?.parent?.key };
  },
  async sql() { return runProbe('sql', {}); },
  async llm({ model }) { return runProbe('llm', { model }); },
  async twg({ issue }) { return runProbe('twg', { issueKey: issue, asApp: true }); },
};

export async function drive(request) {
  const q = Object.fromEntries(Object.entries(request.queryParameters ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  if (!process.env.PROBE_SECRET || q.secret !== process.env.PROBE_SECRET) return json(403, { error: 'forbidden' });
  const step = STEPS[q.step];
  if (!step) return json(400, { error: 'unknown step', steps: Object.keys(STEPS) });
  const t0 = Date.now();
  try {
    const result = await step(q);
    console.log(`[probe:drive] ${q.step} ${JSON.stringify(result).slice(0, 2000)}`);
    return json(200, { step: q.step, at: new Date().toISOString(), ms: Date.now() - t0, result });
  } catch (e) {
    return json(500, { step: q.step, error: String(e), stack: e?.stack?.split('\n').slice(0, 4) });
  }
}
