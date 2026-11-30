#!/usr/bin/env node
// Nexura demo seeder: idempotent (safe to re-run), with --reset.
//
//   $env:ATLASSIAN_SITE="one-atlas-vvvj.atlassian.net"
//   $env:ATLASSIAN_EMAIL="you@example.com"
//   $env:ATLASSIAN_API_TOKEN="<classic API token>"        # never commit; set in your shell only
//   # optional second support agent (for "two agents" in the demo):
//   $env:ATLASSIAN_EMAIL_2="..." ; $env:ATLASSIAN_API_TOKEN_2="..."
//   node scripts/seed/seed.mjs                 # create / refresh the demo
//   node scripts/seed/seed.mjs --reset         # delete everything the seeder created
//   node scripts/seed/seed.mjs --break         # the PM moves epic "Bulk export v2" into Q2 (hero change)
//   node scripts/seed/seed.mjs --restore       # move it back to Q1
//
// SUPPORT_PROJECT (default ORBS "Orbit Support", a JSM service project) and PRODUCT_PROJECT (default ORB "Orbit Platform") are overridable.
import { CUSTOMERS, HERO_CHANGE, LABEL, REQUESTS, VERSIONS, WORK } from './scenario.mjs';

const SITE = process.env.ATLASSIAN_SITE?.replace(/^https?:\/\//, '').replace(/\/$/, '');
const SUPPORT = process.env.SUPPORT_PROJECT ?? 'ORBS';
const PRODUCT = process.env.PRODUCT_PROJECT ?? 'ORB';
const args = new Set(process.argv.slice(2));

function creds(n) {
  const email = process.env[n === 1 ? 'ATLASSIAN_EMAIL' : 'ATLASSIAN_EMAIL_2'];
  const token = process.env[n === 1 ? 'ATLASSIAN_API_TOKEN' : 'ATLASSIAN_API_TOKEN_2'];
  return email && token ? 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64') : null;
}
const AGENT1 = creds(1);
const AGENT2 = creds(2) ?? AGENT1;
if (!SITE || !AGENT1) {
  console.error('Set ATLASSIAN_SITE, ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN (see the header of this file).');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, body, auth = AGENT1, { okStatuses = [] } = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`https://${SITE}${path}`, {
      method,
      headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json', 'X-ExperimentalApi': 'opt-in' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 429) { await sleep(Number(res.headers.get('retry-after') ?? 2) * 1000); continue; }
    const text = await res.text();
    const json = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
    if (res.status >= 300 && !okStatuses.includes(res.status)) {
      throw new Error(`${method} ${path} → ${res.status}: ${typeof json === 'string' ? json.slice(0, 300) : JSON.stringify(json).slice(0, 300)}`);
    }
    await sleep(120); // be polite
    return { status: res.status, json };
  }
  throw new Error(`${method} ${path} → still rate limited`);
}
const get = (p, auth) => call('GET', p, undefined, auth);
const log = (...a) => console.log('·', ...a);

async function search(jql, fields = 'summary') {
  const out = [];
  let next;
  do {
    const q = new URLSearchParams({ jql, fields, maxResults: '100', ...(next ? { nextPageToken: next } : {}) });
    const { json } = await get(`/rest/api/3/search/jql?${q}`);
    out.push(...(json.issues ?? []));
    next = json.nextPageToken;
  } while (next);
  return out;
}

// ---------------- reset ----------------
async function reset() {
  for (const project of [SUPPORT, PRODUCT]) {
    const issues = await search(`project = ${project} AND labels = ${LABEL}`);
    for (const i of issues) { await call('DELETE', `/rest/api/3/issue/${i.key}?deleteSubtasks=true`, undefined, AGENT1, { okStatuses: [404] }); log('deleted', i.key); }
  }
  const { json: versions } = await get(`/rest/api/3/project/${PRODUCT}/versions`);
  for (const v of versions) {
    if (v.description === LABEL || v.name === 'Nexura Probe 0.1') { await call('DELETE', `/rest/api/3/version/${v.id}`, undefined, AGENT1, { okStatuses: [404] }); log('deleted version', v.name); }
  }
  console.log('Reset done. Customers and organisations are kept (harmless, and re-used on the next seed).');
}

// ---------------- helpers ----------------
async function serviceDesk() {
  const { json } = await get('/rest/servicedeskapi/servicedesk?limit=100');
  const sd = json.values.find((s) => s.projectKey === SUPPORT);
  if (!sd) throw new Error(`${SUPPORT} is not a JSM service desk on this site.`);
  const { json: types } = await get(`/rest/servicedeskapi/servicedesk/${sd.id}/requesttype?limit=100`);
  for (const t of types.values) {
    const { json: f } = await get(`/rest/servicedeskapi/servicedesk/${sd.id}/requesttype/${t.id}/field`);
    const required = f.requestTypeFields.filter((x) => x.required).map((x) => x.fieldId);
    const has = new Set(f.requestTypeFields.map((x) => x.fieldId));
    if (has.has('summary') && has.has('description') && required.every((r) => r === 'summary' || r === 'description')) {
      return { id: sd.id, requestTypeId: t.id, requestTypeName: t.name };
    }
  }
  throw new Error(`No request type in ${SUPPORT} accepts just summary + description.`);
}

async function ensureOrg(name, sdId) {
  const { json } = await get('/rest/servicedeskapi/organization?limit=100');
  let org = json.values.find((o) => o.name === name);
  if (!org) { org = (await call('POST', '/rest/servicedeskapi/organization', { name })).json; log('created org', name); }
  await call('POST', `/rest/servicedeskapi/servicedesk/${sdId}/organization`, { organizationId: Number(org.id) }, AGENT1, { okStatuses: [400, 409] });
  return org;
}

async function ensureCustomer(c, sdId, orgId) {
  let accountId;
  const created = await call('POST', '/rest/servicedeskapi/customer', { email: c.email, displayName: c.name }, AGENT1, { okStatuses: [400, 409] });
  if (created.status < 300) { accountId = created.json.accountId; log('created customer', c.name); }
  else {
    const { json } = await get(`/rest/servicedeskapi/servicedesk/${sdId}/customer?query=${encodeURIComponent(c.email)}`);
    accountId = json.values?.[0]?.accountId;
    if (!accountId) {
      // The customer already exists (an earlier seed) but is not in this service project yet:
      // find them through their organization, which they were added to when first created.
      const { json: members } = await get(`/rest/servicedeskapi/organization/${orgId}/user?limit=50`);
      const hit = (members.values ?? []).find((u) => (u.emailAddress ?? '').toLowerCase() === c.email.toLowerCase() || u.displayName === c.name);
      accountId = hit?.accountId;
    }
    if (!accountId) {
      // Last resort: any service project that already has this customer.
      const { json: desks } = await get('/rest/servicedeskapi/servicedesk?limit=100');
      for (const d of desks.values ?? []) {
        const { json } = await get(`/rest/servicedeskapi/servicedesk/${d.id}/customer?query=${encodeURIComponent(c.email)}`);
        accountId = json.values?.[0]?.accountId;
        if (accountId) break;
      }
    }
    if (!accountId) {
      const { json: users } = await get(`/rest/api/3/user/search?query=${encodeURIComponent(c.email)}`);
      accountId = users?.[0]?.accountId;
    }
  }
  if (!accountId) throw new Error(`Could not create or find customer ${c.email}`);
  await call('POST', `/rest/servicedeskapi/servicedesk/${sdId}/customer`, { accountIds: [accountId] }, AGENT1, { okStatuses: [400, 409] });
  await call('POST', `/rest/servicedeskapi/organization/${orgId}/user`, { accountIds: [accountId] }, AGENT1, { okStatuses: [400, 409] });
  return accountId;
}

async function issueTypes(project) {
  const { json } = await get(`/rest/api/3/issue/createmeta/${project}/issuetypes?maxResults=50`);
  const types = json.issueTypes ?? json.values ?? [];
  const find = (...names) => types.find((t) => names.includes(t.name))?.id;
  return { epic: find('Epic'), story: find('Story', 'Task', 'Bug') };
}

// ---------------- seed ----------------
async function seed() {
  const sd = await serviceDesk();
  log(`service desk ${SUPPORT} (#${sd.id}), request type "${sd.requestTypeName}"`);

  const customerIds = {};
  for (const c of CUSTOMERS) {
    const org = await ensureOrg(c.org, sd.id);
    customerIds[c.key] = await ensureCustomer(c, sd.id, org.id);
  }

  const { json: existingVersions } = await get(`/rest/api/3/project/${PRODUCT}/versions`);
  const { json: project } = await get(`/rest/api/3/project/${PRODUCT}`);
  for (const v of VERSIONS) {
    const ex = existingVersions.find((x) => x.name === v.name);
    if (!ex) { await call('POST', '/rest/api/3/version', { name: v.name, releaseDate: v.releaseDate, projectId: Number(project.id), description: LABEL }); log('created version', v.name); }
    else if (ex.releaseDate !== v.releaseDate || ex.released) { await call('PUT', `/rest/api/3/version/${ex.id}`, { releaseDate: v.releaseDate, released: false }); log('reset version', v.name); }
  }

  const types = await issueTypes(PRODUCT);
  const existing = new Map((await search(`project = ${PRODUCT} AND labels = ${LABEL}`)).map((i) => [i.fields.summary, i.key]));
  const keys = {};
  for (const w of WORK) {
    const fields = {
      summary: w.summary,
      labels: [LABEL],
      duedate: w.duedate ?? null,
      fixVersions: w.fixVersion ? [{ name: w.fixVersion }] : [],
      ...(w.parent ? { parent: { key: keys[w.parent] } } : {}),
    };
    const key = existing.get(w.summary);
    if (key) {
      await call('PUT', `/rest/api/3/issue/${key}`, { fields });
      keys[w.ref] = key;
    } else {
      const description = w.description ? { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: w.description }] }] } : undefined;
      const { json } = await call('POST', '/rest/api/3/issue', { fields: { ...fields, project: { key: PRODUCT }, issuetype: { id: w.epic ? types.epic : types.story }, ...(description ? { description } : {}) } });
      keys[w.ref] = json.key;
      log('created', json.key, w.summary);
    }
  }

  const existingReq = new Map((await search(`project = ${SUPPORT} AND labels = ${LABEL}`)).map((i) => [i.fields.summary, i.key]));
  const reqKeys = {};
  for (const r of REQUESTS) {
    let key = existingReq.get(r.summary);
    if (!key) {
      const { json } = await call('POST', '/rest/servicedeskapi/request', {
        serviceDeskId: sd.id,
        requestTypeId: sd.requestTypeId,
        raiseOnBehalfOf: customerIds[r.customer],
        requestFieldValues: { summary: r.summary, description: r.description },
      });
      key = json.issueKey;
      await call('PUT', `/rest/api/3/issue/${key}`, { update: { labels: [{ add: LABEL }] } });
      log('created request', key, r.summary);
    }
    reqKeys[r.ref] = key;
    // Links first, so the comment trigger sees them.
    const { json: issue } = await get(`/rest/api/3/issue/${key}?fields=issuelinks`);
    const linked = new Set((issue.fields.issuelinks ?? []).map((l) => (l.outwardIssue ?? l.inwardIssue)?.key));
    for (const ref of r.links) {
      if (!linked.has(keys[ref])) await call('POST', '/rest/api/3/issueLink', { type: { name: 'Relates' }, inwardIssue: { key }, outwardIssue: { key: keys[ref] } });
    }
  }

  // Replies last. Only post if the exact reply is not already on the request.
  for (const r of REQUESTS) {
    const key = reqKeys[r.ref];
    const { json } = await get(`/rest/servicedeskapi/request/${key}/comment?limit=100`);
    if ((json.values ?? []).some((c) => (c.body ?? '').includes(r.reply.slice(0, 60)))) continue;
    await call('POST', `/rest/servicedeskapi/request/${key}/comment`, { body: r.reply, public: r.public !== false }, r.agent === 2 ? AGENT2 : AGENT1);
    log('replied on', key, r.public === false ? '(internal note)' : '');
  }

  console.log(`\nSeeded. Epic "${WORK[0].summary}" is ${keys['E-export']}. Hero change: node scripts/seed/seed.mjs --break`);
  console.log(AGENT2 === AGENT1 ? 'Note: no second agent configured; all replies come from agent 1.' : 'Replies split across two agents.');
}

async function setHero(due) {
  const [epic] = await search(`project = ${PRODUCT} AND labels = ${LABEL} AND summary ~ "\\"Bulk export v2\\""`);
  if (!epic) throw new Error('Seed first.');
  await call('PUT', `/rest/api/3/issue/${epic.key}`, { fields: { duedate: due } });
  console.log(`${epic.key} due date → ${due}`);
}

try {
  if (args.has('--reset')) await reset();
  else if (args.has('--break')) await setHero(HERO_CHANGE.to);
  else if (args.has('--restore')) await setHero(HERO_CHANGE.from);
  else await seed();
} catch (e) {
  console.error(String(e.message ?? e));
  process.exit(1);
}
