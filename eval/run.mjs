#!/usr/bin/env node
// Nexura evaluation on public Jira data. Uses the SAME @nexura/core engine the Forge app ships
// (pre-filter → deterministic rules extractor → verifier → state machine). No AI, no cost.
//   node eval/run.mjs            → eval/results/*.json, eval/labels/to-label.csv, eval/REPORT.md
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const core = await import(pathToFileURL(join(here, '..', 'packages', 'core', 'dist', 'index.js')).href);
const { processComment, RulesExtractor, evaluatePromise, civilInZone } = core;

const STAFF = { jac: /@atlassian\.com$/i, mongodb: /@(?:mongodb|10gen)\.com$/i };
const NOW = new Date().toISOString();
const TODAY = NOW.slice(0, 10);
const DONE_BAD = /won'?t (?:fix|do)|cannot reproduce|duplicate|obsolete|declined|not a bug|incomplete|timed out|answered/i;

/** Jira wiki markup → plain text, dropping quoted text so we never treat a customer's words as a promise. */
function wikiToText(body) {
  return String(body ?? '')
    .replace(/\{quote\}[\s\S]*?\{quote\}/gi, ' ')
    .replace(/\{(?:code|noformat)[^}]*\}[\s\S]*?\{(?:code|noformat)\}/gi, ' ')
    .replace(/^bq\. .*$/gim, ' ')
    .replace(/\[~[^\]]+\]/g, '@user')
    .replace(/\[([^|\]]+)\|[^\]]+\]/g, '$1')
    .replace(/[*_+]{1}([^*_+\n]+)[*_+]{1}/g, '$1')
    .replace(/\r/g, '');
}

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

function loadSource(source) {
  const dir = join(here, 'data', 'raw', source);
  if (!existsSync(dir)) return null;
  const versions = {};
  const issues = [];
  for (const f of readdirSync(dir)) {
    const data = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    if (f.startsWith('_versions_')) {
      const p = f.slice('_versions_'.length, -'.json'.length);
      versions[p] = data.map((v) => ({ id: String(v.id), name: v.name, projectKey: p, releaseDate: v.releaseDate ?? null, released: !!v.released, archived: !!v.archived }));
    } else issues.push(data);
  }
  return { versions, issues };
}

/** Ground truth for one promise, from the issue's own history (independent of Nexura's state machine). */
function groundTruth(promise, issue, histories, madeAt, versionsById) {
  const f = issue.fields;
  const after = histories.filter((h) => h.created > madeAt);
  const resolution = f.resolution?.name ?? null;
  const resolvedAt = f.resolutiondate ?? null;
  const vid = promise.promisedBy?.versionId ?? promise.target?.versionId;
  if (vid) {
    // Broken the first time the promised version is removed from Fix Version after the promise.
    for (const h of after) {
      for (const it of h.items) {
        if (it.field === 'Fix Version' && it.from === vid && !h.items.some((x) => x.field === 'Fix Version' && x.to === vid)) {
          return { truth: 'broken', reason: `fix version ${it.fromString} removed`, at: h.created };
        }
      }
      for (const it of h.items) if (it.field === 'resolution' && it.toString && DONE_BAD.test(it.toString)) return { truth: 'broken', reason: `resolved ${it.toString}`, at: h.created };
    }
    const finalIn = (f.fixVersions ?? []).some((v) => String(v.id) === vid);
    const v = versionsById.get(vid);
    if (resolution && !DONE_BAD.test(resolution) && finalIn) return { truth: 'kept', reason: `fixed in ${v?.name ?? vid}`, at: resolvedAt };
    if (v?.released && !resolution) return { truth: 'broken', reason: `${v.name} released without the fix`, at: v.releaseDate ? `${v.releaseDate}T23:59:59.000+0000` : null };
    return { truth: 'pending', reason: 'not yet decided', at: null };
  }
  const due = promise.promisedBy?.date;
  if (!due) return { truth: 'unknown', reason: 'no deadline', at: null };
  for (const h of after) for (const it of h.items) if (it.field === 'resolution' && it.toString && DONE_BAD.test(it.toString)) return { truth: 'broken', reason: `resolved ${it.toString}`, at: h.created };
  if (resolution && !DONE_BAD.test(resolution)) return resolvedAt.slice(0, 10) <= due ? { truth: 'kept', reason: 'resolved on time', at: resolvedAt } : { truth: 'broken', reason: 'resolved late', at: `${due}T23:59:59.000+0000` };
  return due < TODAY ? { truth: 'broken', reason: 'deadline passed unresolved', at: `${due}T23:59:59.000+0000` } : { truth: 'pending', reason: 'deadline in the future', at: null };
}

/** Nexura's own verdict today: the deterministic state machine on the issue's current state. */
function nexuraVerdict(promise, issue, versionsById) {
  const f = issue.fields;
  const category = f.status?.statusCategory?.key === 'done' ? 'done' : f.status?.statusCategory?.key === 'indeterminate' ? 'indeterminate' : 'new';
  const workItem = {
    key: issue.key, statusCategory: category, resolution: f.resolution?.name ?? null, resolutionDate: f.resolutiondate ?? null, dueDate: f.duedate ?? null,
    fixVersions: (f.fixVersions ?? []).map((v) => versionsById.get(String(v.id)) ?? { id: String(v.id), name: v.name, releaseDate: v.releaseDate ?? null, released: !!v.released }),
    parentKey: f.parent?.key ?? null,
  };
  const vid = promise.promisedBy?.versionId ?? promise.target?.versionId;
  const ev = evaluatePromise({ state: 'open', promisedBy: promise.promisedBy, target: { ...promise.target, workItemKey: issue.key }, promiseKind: promise.promiseKind },
    { workItem, epic: null, promisedVersion: vid ? versionsById.get(vid) ?? null : null }, TODAY, NOW, { atRiskDays: 0 });
  return { state: ev.state, reason: ev.reason.text };
}

const report = { generatedAt: NOW, sources: {}, totals: {} };
const labelRows = [['source', 'issue', 'comment_id', 'nexura', 'sentence', 'is_promise_label(Y/N)']];
const examples = { broken: [], rejected: [], possible: [] };
let seedRand = 42;
const rand = () => ((seedRand = (seedRand * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

for (const source of ['jac', 'mongodb']) {
  const data = loadSource(source);
  if (!data) continue;
  const versionsById = new Map(Object.values(data.versions).flat().map((v) => [v.id, v]));
  const s = { issues: data.issues.length, comments: 0, staffComments: 0, prefilterPass: 0, promises: 0, possible: 0, rejectedByVerifier: 0,
    byKind: {}, truth: { broken: 0, kept: 0, pending: 0, unknown: 0 }, agreement: { agree: 0, disagree: 0 }, confusion: {},
    leadDays: [], silentBreaks: 0, versionPromises: 0, datePromises: 0 };
  for (const issue of data.issues) {
    const f = issue.fields;
    const histories = [...(issue.changelog?.histories ?? [])].sort((a, b) => a.created.localeCompare(b.created));
    const comments = [...(f.comment?.comments ?? [])].sort((a, b) => a.created.localeCompare(b.created));
    const projectKey = f.project.key;
    for (const c of comments) {
      s.comments++;
      const staff = STAFF[source].test(c.author?.name ?? '') || STAFF[source].test(c.author?.key ?? '');
      if (staff) s.staffComments++;
      const out = await processComment({
        body: wikiToText(c.body), author: { accountId: c.author?.key ?? 'unknown', isInternal: staff }, reporterAccountId: f.reporter?.key ?? null,
        isPublic: null, madeAt: c.created, timeZone: 'UTC',
        issue: { key: issue.key, projectKey, parentKey: f.parent?.key ?? null, linkedKeys: [], linkedParents: {} },
        versions: data.versions[projectKey] ?? [],
      }, new RulesExtractor());
      if (out.prefilter.pass) s.prefilterPass++;
      s.rejectedByVerifier += out.rejected.length;
      for (const r of out.rejected.slice(0, 1)) if (examples.rejected.length < 8) examples.rejected.push({ source, issue: issue.key, reasons: r.reasons });
      for (const p of out.promises) {
        const sentence = p.quote;
        if (p.initialState === 'needs_confirmation') {
          s.possible++;
          if (examples.possible.length < 6) examples.possible.push({ source, issue: issue.key, quote: sentence, reasons: p.reasons });
          labelRows.push([source, issue.key, c.id, 'possible', sentence.replace(/"/g, "'"), '']);
          continue;
        }
        s.promises++;
        s.byKind[p.promiseKind] = (s.byKind[p.promiseKind] ?? 0) + 1;
        if (p.promisedBy?.versionId) s.versionPromises++; else if (p.promisedBy?.date) s.datePromises++;
        labelRows.push([source, issue.key, c.id, 'promise', sentence.replace(/"/g, "'"), '']);
        const gt = groundTruth(p, issue, histories, c.created, versionsById);
        s.truth[gt.truth]++;
        const nx = nexuraVerdict(p, issue, versionsById);
        if (gt.truth === 'broken' || gt.truth === 'kept') {
          const nxBucket = nx.state === 'broken' ? 'broken' : nx.state === 'kept' ? 'kept' : 'other';
          const key = `truth_${gt.truth}__nexura_${nxBucket}`;
          s.confusion[key] = (s.confusion[key] ?? 0) + 1;
          if (nxBucket === gt.truth) s.agreement.agree++; else s.agreement.disagree++;
        }
        if (gt.truth === 'broken' && gt.at) {
          const next = comments.find((x) => x.created > gt.at);
          const resolved = f.resolutiondate && f.resolutiondate > gt.at ? f.resolutiondate : null;
          const heard = [next?.created, resolved].filter(Boolean).sort()[0];
          if (heard) s.leadDays.push(days(gt.at, heard)); else s.silentBreaks++;
          if (examples.broken.length < 8) examples.broken.push({ source, issue: issue.key, quote: sentence, promised: p.promisedBy?.versionName ?? p.promisedBy?.date, truth: gt.reason, nexura: nx.reason, customerHeardAfterDays: heard ? Math.round(days(gt.at, heard)) : null });
        }
      }
    }
  }
  // Add a random sample of comments that the pre-filter dropped but mention a version or date (recall check).
  report.sources[source] = { ...s, leadDaysMedian: median(s.leadDays), leadDays: undefined, leadSamples: s.leadDays.length };
}

const all = Object.values(report.sources);
const sum = (k) => all.reduce((n, s) => n + (s[k] ?? 0), 0);
report.totals = {
  issues: sum('issues'), comments: sum('comments'), staffComments: sum('staffComments'), prefilterPass: sum('prefilterPass'),
  screenedOutPct: sum('comments') ? Math.round((1 - sum('prefilterPass') / sum('comments')) * 1000) / 10 : null,
  promises: sum('promises'), possible: sum('possible'), rejectedByVerifier: sum('rejectedByVerifier'),
  agree: all.reduce((n, s) => n + s.agreement.agree, 0), disagree: all.reduce((n, s) => n + s.agreement.disagree, 0),
  silentBreaks: sum('silentBreaks'),
};
report.examples = examples;
mkdirSync(join(here, 'results'), { recursive: true });
mkdirSync(join(here, 'labels'), { recursive: true });
writeFileSync(join(here, 'results', 'latest.json'), JSON.stringify(report, null, 2));
writeFileSync(join(here, 'labels', 'to-label.csv'), labelRows.map((r) => r.map((x) => `"${String(x).replace(/\n/g, ' ')}"`).join(',')).join('\n') + '\n');
console.log(JSON.stringify({ totals: report.totals, sources: Object.fromEntries(Object.entries(report.sources).map(([k, v]) => [k, { comments: v.comments, staff: v.staffComments, pass: v.prefilterPass, promises: v.promises, possible: v.possible, truth: v.truth, confusion: v.confusion, leadDaysMedian: v.leadDaysMedian, leadSamples: v.leadSamples, silentBreaks: v.silentBreaks }])) }, null, 2));
