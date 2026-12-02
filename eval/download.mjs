#!/usr/bin/env node
// Polite downloader for public Jira data. Caches raw JSON in eval/data/raw/<source>/ (gitignored).
//   node eval/download.mjs --source jac --jql "project = JRASERVER AND ..." --max 400
// Rate limit: 1 request per second, backs off on 429/503. Read-only, anonymous, public endpoints.
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCES = {
  jac: 'https://jira.atlassian.com',
  mongodb: 'https://jira.mongodb.org',
};
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]]] : acc), []));
const source = args.source ?? 'jac';
const base = SOURCES[source];
if (!base || !args.jql) { console.error('Usage: --source jac|mongodb --jql "<JQL>" [--max 400]'); process.exit(1); }
const max = Number(args.max ?? 300);
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'data', 'raw', source);
mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function get(path) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const wait = Math.max(0, 1000 - (Date.now() - last));
    if (wait) await sleep(wait);
    last = Date.now();
    const res = await fetch(base + path, { headers: { Accept: 'application/json', 'User-Agent': 'nexura-eval/0.1 (Codegeist research; polite, cached)' } });
    if (res.status === 429 || res.status === 503) { await sleep(Number(res.headers.get('retry-after') ?? 10) * 1000); continue; }
    if (!res.ok) throw new Error(`${res.status} ${path}`);
    return res.json();
  }
  throw new Error(`gave up: ${path}`);
}

const projects = new Set();
let startAt = 0;
let saved = 0;
while (saved < max) {
  const q = new URLSearchParams({ jql: args.jql, startAt: String(startAt), maxResults: '50', fields: 'summary,status,resolution,resolutiondate,created,fixVersions,duedate,reporter,project,issuelinks,parent,comment', expand: 'changelog' });
  const page = await get(`/rest/api/2/search?${q}`);
  for (const issue of page.issues ?? []) {
    const file = join(out, `${issue.key}.json`);
    projects.add(issue.fields.project.key);
    if (!existsSync(file)) writeFileSync(file, JSON.stringify(issue));
    saved++;
    if (saved >= max) break;
  }
  process.stdout.write(`\r${source}: ${saved}/${Math.min(max, page.total ?? max)} issues`);
  startAt += page.issues?.length ?? 0;
  if (!page.issues?.length || startAt >= (page.total ?? 0)) break;
}
for (const p of projects) {
  const file = join(out, `_versions_${p}.json`);
  if (!existsSync(file)) writeFileSync(file, JSON.stringify(await get(`/rest/api/2/project/${p}/versions`)));
}
console.log(`\nSaved ${saved} issues and versions for ${[...projects].join(', ')} → ${out}`);
