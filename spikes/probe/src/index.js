// Nexura Phase-1 probe backend. Throwaway: answers feasibility questions, logs everything.
import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';
import { sql, migrationRunner } from '@forge/sql';
import { chat } from '@forge/llm';

const log = (tag, obj) => console.log(`[probe:${tag}] ${JSON.stringify(obj)}`);

// ---------------- Spike 2: trigger payloads ----------------
export async function logEvent(event) {
  // Log shape, not content: keep the comment body out of logs beyond a short preview.
  const summary = {
    eventType: event.eventType,
    selfGenerated: event.selfGenerated,
    issueKey: event.issue?.key,
    commentId: event.comment?.id,
    commentAuthor: event.comment?.author?.accountId,
    commentVisibility: event.comment?.visibility ?? null,
    jsdPublic: event.comment?.jsdPublic ?? null,
    changelog: event.changelog?.items?.map((i) => ({
      field: i.field, fieldId: i.fieldId, from: i.from, fromString: i.fromString, to: i.to, toString: i.toString,
    })),
    version: event.version
      ? { id: event.version.id, name: event.version.name, releaseDate: event.version.releaseDate, released: event.version.released }
      : undefined,
    topLevelKeys: Object.keys(event),
    receivedAt: new Date().toISOString(),
    eventTimestamp: event.timestamp,
  };
  log('event', summary);
}

export async function logScheduled(event) {
  log('scheduled', { at: new Date().toISOString(), keys: Object.keys(event ?? {}) });
}

// ---------------- Spike 6: Forge SQL ----------------
const DDL_PROMISES = `CREATE TABLE IF NOT EXISTS promises (
  id VARCHAR(64) PRIMARY KEY,
  source_issue_key VARCHAR(64) NOT NULL,
  customer_org VARCHAR(128),
  owner_account_id VARCHAR(128),
  state VARCHAR(32) NOT NULL,
  target_key VARCHAR(64),
  promised_by DATE,
  quote TEXT NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_state (state),
  INDEX idx_customer_state (customer_org, state),
  INDEX idx_owner_state (owner_account_id, state),
  INDEX idx_target (target_key)
)`;

export async function migrate() {
  try {
    migrationRunner.enqueue('v001_create_promises', DDL_PROMISES);
    await migrationRunner.run();
    log('migrate', { ok: true, done: await migrationRunner.list() });
  } catch (e) {
    log('migrate', { ok: false, error: String(e) });
  }
}

async function sqlProbe() {
  await migrate();
  const id = `probe-${Date.now()}`;
  const t0 = Date.now();
  await sql
    .prepare(
      'INSERT INTO promises (id, source_issue_key, customer_org, owner_account_id, state, target_key, promised_by, quote, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())',
    )
    .bindParams(id, 'SUP-1', 'Acme Health', 'acct-1', 'open', 'PROD-12', '2027-03-31', 'This will ship in Q1.')
    .execute();
  const tInsert = Date.now() - t0;
  const t1 = Date.now();
  const res = await sql
    .prepare('SELECT id, state, customer_org, target_key FROM promises WHERE customer_org = ? AND state = ? ORDER BY promised_by LIMIT 20')
    .bindParams('Acme Health', 'open')
    .execute();
  const tSelect = Date.now() - t1;
  const byTarget = await sql
    .prepare('SELECT COUNT(*) AS n FROM promises WHERE target_key IN (?, ?, ?)')
    .bindParams('PROD-12', 'PROD-13', 'PROD-14')
    .execute();
  return { insertMs: tInsert, selectMs: tSelect, rows: res.rows.length, byTarget: byTarget.rows };
}

// ---------------- Spike 3: Forge LLM structured extraction ----------------
const EXTRACT_TOOL = {
  type: 'function',
  function: {
    name: 'record_promises',
    description: 'Record every commitment the internal author makes to the customer. Quote exactly. Return an empty list if unsure.',
    parameters: {
      type: 'object',
      properties: {
        promises: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              quote: { type: 'string', description: 'Exact verbatim span from the comment.' },
              promisedByRaw: { type: 'string' },
              kind: { type: 'string', enum: ['date', 'version', 'quarter', 'relative', 'conditional'] },
              targetMention: { type: 'string' },
              isConditional: { type: 'boolean' },
              confidence: { type: 'number' },
            },
            required: ['quote', 'promisedByRaw', 'kind', 'isConditional', 'confidence'],
          },
        },
      },
      required: ['promises'],
    },
  },
};

async function llmProbe(model = 'claude-haiku-5-5') {
  const comment =
    "Hi Dana, thanks for your patience. The export bug is fixed in the 3.2 release, and we'll have the SSO workaround to you by Friday. " +
    "We'll also look into the dashboard slowness.";
  const t0 = Date.now();
  const res = await chat({
    model,
    max_completion_tokens: 800,
    messages: [
      { role: 'system', content: 'You extract customer commitments from support replies. Evidence first. Quote exactly. Abstain rather than guess.' },
      { role: 'user', content: comment },
    ],
    tools: [EXTRACT_TOOL],
    tool_choice: { type: 'function', function: { name: 'record_promises' } },
  });
  const ms = Date.now() - t0;
  const call = res.choices?.[0]?.message?.tool_calls?.[0];
  let parsed = null;
  try { parsed = JSON.parse(call?.function?.arguments ?? 'null'); } catch { parsed = call?.function?.arguments; }
  return { model, latencyMs: ms, usage: res.usage, finish: res.choices?.[0]?.finish_reason, parsed };
}

// ---------------- Spike 1: Teamwork Graph ----------------
// Try both principals: asUser (documented) and asApp (needed for trigger-time impact analysis).
async function twg(principal, query, variables = {}) {
  const t0 = Date.now();
  try {
    const client = principal === 'app' ? api.asApp() : api.asUser();
    if (typeof client.requestTeamworkGraph !== 'function') return { error: `requestTeamworkGraph not available on as${principal}()` };
    const res = await client.requestTeamworkGraph(query, variables);
    const body = typeof res?.json === 'function' ? await res.json() : res;
    return { ms: Date.now() - t0, status: res?.status, body };
  } catch (e) {
    return { ms: Date.now() - t0, error: String(e) };
  }
}

async function twgProbe(issueKey, asApp = false) {
  const principals = asApp ? ['app'] : ['user', 'app'];
  const out = {};
  for (const p of principals) {
    out[`echo_${p}`] = await twg(p, 'query nexura_echoProbe { echo(myString: "Hello Nexura") }');
    // Raw cypher is documented as unavailable to new apps: record the actual error.
    out[`rawCypher_${p}`] = await twg(
      p,
      'query nexura_rawCypherProbe($q: String!) { cypherQuery(query: $q, first: 5) { edges { node { __typename } } } }',
      { q: 'MATCH (n:JiraWorkItem) RETURN n LIMIT 1' },
    );
  }
  // Jira REST baseline for the same traversal (GraphPort fallback).
  if (issueKey) {
    const client = asApp ? api.asApp() : api.asUser();
    const r = await client.requestJira(route`/rest/api/3/issue/${issueKey}?fields=parent,fixVersions,issuelinks,assignee,duedate,status,resolution`);
    const j = await r.json();
    out.jiraRest = {
      status: r.status,
      parent: j.fields?.parent?.key,
      fixVersions: j.fields?.fixVersions?.map((v) => ({ id: v.id, name: v.name, releaseDate: v.releaseDate })),
      links: j.fields?.issuelinks?.map((l) => ({ type: l.type?.name, in: l.inwardIssue?.key, out: l.outwardIssue?.key })),
      assignee: j.fields?.assignee?.accountId,
      issueStatusCategory: j.fields?.status?.statusCategory?.key,
    };
    const orgs = await client.requestJira(route`/rest/servicedeskapi/organization?limit=10`, { headers: { 'X-ExperimentalApi': 'opt-in' } });
    out.jsmOrgs = { status: orgs.status, body: await orgs.json().catch(() => null) };
  }
  return out;
}

// ---------------- Spike 4/5: action used by agent + MCP ----------------
export async function listPromises(payload) {
  log('action', { inputs: { state: payload?.state }, contextKeys: Object.keys(payload?.context ?? {}) });
  try {
    const q = payload?.state
      ? sql.prepare('SELECT id, source_issue_key, customer_org, state, quote FROM promises WHERE state = ? LIMIT 20').bindParams(payload.state)
      : sql.prepare('SELECT id, source_issue_key, customer_org, state, quote FROM promises LIMIT 20');
    const { rows } = await q.execute();
    return { promises: rows, source: 'nexura-probe-ledger' };
  } catch (e) {
    return { promises: [], error: String(e) };
  }
}

// ---------------- runner resolver ----------------
export async function runProbe(which, payload = {}) {
  const results = {};
  const wrap = async (name, fn) => {
    try { results[name] = await fn(); } catch (e) { results[name] = { error: String(e) }; }
    log(name, results[name]);
  };
  if (which === 'all' || which === 'sql') await wrap('sql', sqlProbe);
  if (which === 'all' || which === 'llm') await wrap('llm', () => llmProbe(payload.model));
  if (which === 'all' || which === 'twg') await wrap('twg', () => twgProbe(payload.issueKey, payload.asApp));
  return results;
}

const r = new Resolver();
r.define('run', async ({ payload }) => runProbe(payload?.which ?? 'all', payload ?? {}));
export const resolver = r.getDefinitions();
