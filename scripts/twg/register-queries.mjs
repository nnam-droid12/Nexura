#!/usr/bin/env node
// Registers Nexura's persisted Teamwork Graph (Cypher) queries for the Nexura app.
// Only an app contributor can register them. Run once (re-running is safe: identical Cypher returns the same key).
//
//   $env:ATLASSIAN_SITE="one-atlas-vvvj.atlassian.net"
//   $env:ATLASSIAN_EMAIL="<your Atlassian email>"
//   $env:ATLASSIAN_API_TOKEN="<classic API token>"   # never commit
//   node scripts/twg/register-queries.mjs
//
// Writes the returned query keys to app/src/twg-queries.json (query keys are not secret).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const SITE = process.env.ATLASSIAN_SITE?.replace(/^https?:\/\//, '').replace(/\/$/, '');
const EMAIL = process.env.ATLASSIAN_EMAIL;
const TOKEN = process.env.ATLASSIAN_API_TOKEN;
if (!SITE || !EMAIL || !TOKEN) {
  console.error('Set ATLASSIAN_SITE, ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN first (see the header of this file).');
  process.exit(1);
}
const manifest = readFileSync(join(root, 'app', 'manifest.yml'), 'utf8');
const appId = /id:\s*(ari:cloud:ecosystem::app\/[0-9a-f-]+)/.exec(manifest)?.[1];
if (!appId) { console.error('Could not read app.id from app/manifest.yml'); process.exit(1); }

// Relationship names follow the documented pattern: "Jira work item has child Jira work item" → jira_work_item_has_child_jira_work_item.
const QUERIES = {
  // The plan behind one work item: its parent epic, its releases and the company goals it (or its epic) contributes to.
  workItemContext: {
    name: 'nexura_workItemContext',
    cypher: [
      'MATCH (w:JiraWorkItem {ari: $workItemAri})',
      'OPTIONAL MATCH (epic:JiraWorkItem)-[:jira_work_item_has_child_jira_work_item]->(w)',
      'OPTIONAL MATCH (v:JiraVersion)-[:jira_version_links_jira_work_item]->(w)',
      'OPTIONAL MATCH (w)-[:jira_work_item_contributes_to_atlassian_goal]->(g:AtlassianGoal)',
      'OPTIONAL MATCH (epic)-[:jira_work_item_contributes_to_atlassian_goal]->(eg:AtlassianGoal)',
      'RETURN w, collect(distinct epic) AS epics, collect(distinct v) AS versions, collect(distinct g) AS goals, collect(distinct eg) AS epicGoals',
    ].join(' '),
    paramsSchema: [{ name: 'workItemAri', required: true, type: 'ARI' }],
  },
  // Everything under an epic (for impact analysis across the graph).
  epicChildren: {
    name: 'nexura_epicChildren',
    cypher: 'MATCH (e:JiraWorkItem {ari: $epicAri})-[:jira_work_item_has_child_jira_work_item]->(c:JiraWorkItem) RETURN c',
    paramsSchema: [{ name: 'epicAri', required: true, type: 'ARI' }],
  },
};

const auth = 'Basic ' + Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64');
const out = {};
let failed = false;
for (const [key, q] of Object.entries(QUERIES)) {
  const res = await fetch(`https://${SITE}/gateway/api/twg/cypher-queries`, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ appId, name: q.name, cypher: q.cypher, paramsSchema: q.paramsSchema }),
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  if (res.status === 200 || res.status === 201) {
    out[key] = body.queryKey;
    console.log(`✔ ${q.name} → ${body.queryKey} (${res.status === 201 ? 'created' : 'already registered'})`);
  } else {
    failed = true;
    console.error(`✖ ${q.name}: HTTP ${res.status} ${typeof body === 'string' ? body.slice(0, 400) : JSON.stringify(body).slice(0, 400)}`);
  }
}
if (Object.keys(out).length) {
  const file = join(root, 'app', 'src', 'twg-queries.json');
  writeFileSync(file, JSON.stringify({ appId, ...out }, null, 2) + '\n');
  console.log(`\nWrote ${file}. Tell Claude it is done; the app will be redeployed to use the Teamwork Graph.`);
}
process.exit(failed ? 1 : 0);
