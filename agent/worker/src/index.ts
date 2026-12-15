/**
 * Nexura Photo Inspector: an A2A 1.0 remote agent for Jira, on Cloudflare Workers.
 *
 * Jira -> Forge (rovo:agentConnector) -> this Worker. Assign a complaint to the agent (or drag it to its
 * workflow column) and it reads the ticket's photos with Gemini, streams the findings, and asks a person to
 * approve before anything is written back. On approval it posts an internal note and stores the findings in
 * the issue property `nexura.photoFindings`, which the Nexura app shows in its panel.
 *
 * Photos are streamed from Jira to Gemini's Files API without being decoded here, so the Worker stays within
 * the free plan's CPU limit.
 */
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { findingsMarkdown, findingsNote, inspectionPrompt, isApproval, isRefusal, RESPONSE_SCHEMA, toFindings, type Findings } from './findings';

export interface Env {
  TASKS: KVNamespace;
  APP_ARI: string;          // ari:cloud:ecosystem::app/<uuid> of the Photo Inspector Forge app
  GEMINI_API_KEY: string;   // secret: wrangler secret put GEMINI_API_KEY
  GEMINI_MODEL?: string;    // default gemini-3.5-flash, falls back to gemini-3.5-flash-lite
  FAKE_GEMINI?: string;     // "true" in tests: no call to Google
}

const JWKS = createRemoteJWKSet(new URL('https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json'));
const MAX_PHOTOS = 6;
const MAX_BYTES = 15 * 1024 * 1024;

type State = 'TASK_STATE_WORKING' | 'TASK_STATE_INPUT_REQUIRED' | 'TASK_STATE_COMPLETED' | 'TASK_STATE_CANCELED' | 'TASK_STATE_FAILED' | 'TASK_STATE_REJECTED';
const TERMINAL: State[] = ['TASK_STATE_COMPLETED', 'TASK_STATE_CANCELED', 'TASK_STATE_FAILED', 'TASK_STATE_REJECTED'];

interface Issue { id: string; key: string; summary: string; description: string }
interface TaskRec {
  id: string; contextId: string; installationId: string; state: State; text: string; at: string;
  issue?: Issue; source?: Issue | null; findings?: Findings; artifacts: { artifactId: string; name: string; parts: { text: string }[] }[];
  /** Photos are with Gemini and it was busy: the next poll after `nextAt` tries again. */
  pending?: { files: { uri: string; mimeType: string }[]; names: string[]; correction?: string; tries: number; nextAt: number; lockedUntil: number };
  ctxSaved?: boolean;
}
interface Caller { installationId: string; apiBaseUrl: string; userToken: string | null }

// ---------------- protocol helpers ----------------

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const agentMessage = (t: TaskRec, text: string) => ({ role: 'ROLE_AGENT', messageId: uuid(), taskId: t.id, contextId: t.contextId, parts: [{ text }] });
const taskJson = (t: TaskRec) => ({ id: t.id, contextId: t.contextId, status: { state: t.state, message: agentMessage(t, t.text), timestamp: t.at }, ...(t.artifacts.length ? { artifacts: t.artifacts } : {}) });
const rpcResult = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: unknown, code: number, message: string, reason: string) => ({
  jsonrpc: '2.0', id, error: { code, message, data: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'a2a-protocol.org', metadata: {} }] },
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const loadTask = async (env: Env, id: string) => (await env.TASKS.get<TaskRec>(`task:${id}`, 'json')) ?? null;
const saveTask = async (env: Env, t: TaskRec) => {
  const newCtx = !t.ctxSaved;
  t.ctxSaved = true;
  await env.TASKS.put(`task:${t.id}`, JSON.stringify(t), { expirationTtl: 60 * 60 * 24 * 7 });
  if (newCtx) await env.TASKS.put(`ctx:${t.installationId}:${t.contextId}`, t.id, { expirationTtl: 60 * 60 * 24 * 7 });
};

/** One place that changes task state: saves it and, when streaming, sends the event. */
class Emitter {
  private env: Env;
  private rpcId: unknown;
  private write?: (obj: unknown) => Promise<void>;
  private first: boolean;
  constructor(env: Env, rpcId: unknown, write?: (obj: unknown) => Promise<void>, first = true) { this.env = env; this.rpcId = rpcId; this.write = write; this.first = first; }
  async status(t: TaskRec, state: State, text: string) {
    t.state = state; t.text = text; t.at = now();
    console.log(`status ${t.id.slice(0, 8)} ${state}: ${text.slice(0, 160)}`);
    await saveTask(this.env, t);
    if (!this.write) return;
    if (this.first) { this.first = false; await this.write(rpcResult(this.rpcId, { task: taskJson(t) })); return; }
    await this.write(rpcResult(this.rpcId, { statusUpdate: { taskId: t.id, contextId: t.contextId, status: { state, message: agentMessage(t, text), timestamp: t.at } } }));
  }
  async artifact(t: TaskRec, name: string, text: string) {
    const artifact = { artifactId: uuid(), name, parts: [{ text }] };
    console.log(`artifact ${t.id.slice(0, 8)} ${name} (${text.length} chars)`);
    t.artifacts = [...t.artifacts.filter((a) => a.name !== name), artifact];
    await saveTask(this.env, t);
    if (this.write) await this.write(rpcResult(this.rpcId, { artifactUpdate: { taskId: t.id, contextId: t.contextId, artifact, append: false, lastChunk: true } }));
  }
}

// ---------------- Jira (as the invoking user) ----------------

async function jira(c: Caller, path: string, init: RequestInit = {}): Promise<Response> {
  if (!c.userToken) throw new Error('Jira did not send a user token.');
  return fetch(`${c.apiBaseUrl.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${c.userToken}`, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
  });
}

interface Attachment { id: string; filename: string; mimeType: string; size: number }
async function photosOf(c: Caller, issueId: string): Promise<Attachment[]> {
  const r = await jira(c, `/rest/api/3/issue/${encodeURIComponent(issueId)}?fields=attachment`);
  if (!r.ok) throw new Error(`Jira answered ${r.status} when listing the photos.`);
  const j = (await r.json()) as { fields?: { attachment?: Attachment[] } };
  return (j.fields?.attachment ?? []).filter((a) => /^image\/(jpeg|png|webp|heic|heif)$/i.test(a.mimeType) && a.size > 0 && a.size <= MAX_BYTES).slice(0, MAX_PHOTOS);
}

// ---------------- Gemini ----------------

const GEMINI = 'https://generativelanguage.googleapis.com';

/** Streams one attachment from Jira into Gemini's Files API and returns its file URI. */
async function upload(env: Env, c: Caller, a: Attachment): Promise<{ uri: string; mimeType: string }> {
  const start = await fetch(`${GEMINI}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': env.GEMINI_API_KEY, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(a.size), 'X-Goog-Upload-Header-Content-Type': a.mimeType, 'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: a.filename.slice(0, 100) } }),
  });
  const url = start.headers.get('x-goog-upload-url');
  if (!start.ok || !url) { const why = (await start.text()).slice(0, 400); console.warn(`Gemini upload start ${start.status}: ${why}`); throw new Error(`Gemini refused the upload (${start.status}).`); }
  const src = await jira(c, `/rest/api/3/attachment/content/${encodeURIComponent(a.id)}`, { headers: { Accept: '*/*' } });
  if (!src.ok || !src.body) throw new Error(`Jira answered ${src.status} when downloading ${a.filename}.`);
  // A fixed-length stream passes the bytes through without buffering or decoding them here.
  const FLS = (globalThis as unknown as { FixedLengthStream?: new (n: number) => TransformStream }).FixedLengthStream;
  let body: BodyInit;
  if (FLS) { const fls = new FLS(a.size); void src.body.pipeTo(fls.writable); body = fls.readable; } else body = await src.arrayBuffer();
  const done = await fetch(url, { method: 'POST', headers: { 'Content-Length': String(a.size), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, body });
  if (!done.ok) throw new Error(`Gemini could not store ${a.filename} (${done.status}).`);
  const f = ((await done.json()) as { file?: { uri?: string; mimeType?: string } }).file;
  if (!f?.uri) throw new Error(`Gemini did not return a file for ${a.filename}.`);
  return { uri: f.uri, mimeType: f.mimeType ?? a.mimeType };
}

/** A busy Gemini (503 or 429 at peak times) is tried again for about four minutes. */
const MAX_TRIES = 16;
const RETRY_MS = 12_000;
/** A job with no progress for this long was cut off (the platform ended it): say so instead of hanging. */
const STALE_MS = 120_000;

/** Tries the configured model, then current fallbacks, so a retired or busy model does not stop the agent. */
async function inspectOnce(env: Env, files: { uri: string; mimeType: string }[], prompt: string): Promise<{ raw: unknown; model: string } | { busy: string }> {
  let busy = '';
  const models = [...new Set([env.GEMINI_MODEL, 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'].filter(Boolean) as string[])];
  let last = '';
  for (const model of models) {
    const r = await fetch(`${GEMINI}/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      signal: AbortSignal.timeout(25_000),
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }, ...files.map((f) => ({ file_data: { mime_type: f.mimeType, file_uri: f.uri } }))] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
      }),
    }).catch((e: unknown) => { console.warn(`Gemini ${model} did not answer: ${e instanceof Error ? e.message : String(e)}`); return null; });
    if (!r) { busy += `${model}: timeout `; continue; }
    if (r.status === 404 || r.status === 403) { last = `${model}: ${r.status}`; console.warn(`Gemini model ${model} unavailable (${r.status}): ${(await r.text()).slice(0, 200)}`); continue; }
    if (r.status === 429 || r.status >= 500) { busy += `${model}: ${r.status} `; console.warn(`Gemini ${model} busy (${r.status}): ${(await r.text()).slice(0, 160)}`); continue; }
    if (!r.ok) throw new Error(`Gemini answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
    const text = j.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('') ?? '';
    console.log(`Gemini ${model} answered (${text.length} chars)`);
    return { raw: JSON.parse(text), model };
  }
  if (busy) return { busy };
  throw new Error(`No Gemini model is available to this key (${last}).`);
}

function fakeInspection(files: string[]): unknown {
  return {
    photos: files.map((f, i) => (/label/i.test(f)
      ? { index: i + 1, shows: 'label', defect: 'none', where: '', size: 'not measurable from photo', count: null, partNo: '7741-B', lotNo: 'L2612', qty: 600, supplier: null, observation: 'A box label with part, lot and quantity.', confidence: 'high' }
      : { index: i + 1, shows: 'part', defect: 'crack', where: 'bend radius next to the mounting hole', size: 'not measurable from photo', count: 2, partNo: null, lotNo: null, qty: null, supplier: null, observation: 'Two brackets with a visible crack at the bend.', confidence: 'medium' })),
    defect: 'crack', summary: 'The photos show cracked brackets at the bend radius next to the mounting hole.', matchesComplaint: 'yes', matchReason: 'The customer reports cracks at the bend radius.',
  };
}

// ---------------- the work ----------------

/** Plain text of an Atlassian Document Format value. */
function adfText(node: unknown): string {
  if (!node || typeof node !== 'object') return typeof node === 'string' ? node : '';
  const n = node as { type?: string; text?: string; content?: unknown[] };
  const inner = (n.content ?? []).map(adfText).join(n.type === 'doc' ? '\n' : '');
  return (n.text ?? '') + inner + (n.type === 'paragraph' ? '\n' : '');
}

/**
 * Nexura opens inspections as "Photo inspection for KCQ-31" work items whose description starts with
 * "Complaint: KCQ-31". The photos and the complaint text then come from that complaint.
 */
async function sourceComplaint(c: Caller, issue: Issue): Promise<Issue | null> {
  const key = (`${issue.description}\n${issue.summary}`.match(/Complaint:\s*([A-Z][A-Z0-9_]+-\d+)/) ?? issue.summary.match(/Photo inspection for ([A-Z][A-Z0-9_]+-\d+)/))?.[1];
  if (!key || key === issue.key) return null;
  const r = await jira(c, `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,description`);
  if (!r.ok) throw new Error(`I cannot open the complaint ${key} (Jira answered ${r.status}). Check that you can see it.`);
  const j = (await r.json()) as { id: string; key: string; fields: { summary?: string; description?: unknown } };
  return { id: j.id, key: j.key, summary: j.fields.summary ?? '', description: adfText(j.fields.description).trim() };
}

async function runInspection(env: Env, c: Caller, t: TaskRec, emit: Emitter, correction?: string): Promise<void> {
  if (t.source === undefined) t.source = await sourceComplaint(c, t.issue!);
  const issue = t.source ?? t.issue!;
  await emit.status(t, 'TASK_STATE_WORKING', t.source ? `Reading complaint **${issue.key}** and looking for its photos…` : `Looking for photos on **${issue.key}**…`);
  const photos = await photosOf(c, issue.id);
  if (!photos.length) {
    await emit.status(t, 'TASK_STATE_COMPLETED', `**${issue.key}** has no photos attached (JPEG, PNG or WebP). Ask the customer for a photo of the box label and a close-up of a defective part, then assign me again.`);
    return;
  }
  await emit.status(t, 'TASK_STATE_WORKING', `Found ${photos.length} photo${photos.length > 1 ? 's' : ''}: ${photos.map((p) => p.filename).join(', ')}. Sending them to Gemini…`);
  const names = photos.map((p) => p.filename);
  if (env.FAKE_GEMINI === 'true') { await finishInspection(t, emit, fakeInspection(names), names, 'test model'); return; }
  const files = [];
  for (const p of photos) files.push(await upload(env, c, p));
  t.pending = { files, names, correction, tries: 0, nextAt: 0, lockedUntil: 0 };
  await emit.status(t, 'TASK_STATE_WORKING', 'Inspecting the photos…');
  await advance(env, t, emit);
}

async function finishInspection(t: TaskRec, emit: Emitter, raw: unknown, names: string[], model: string): Promise<void> {
  const issue = t.source ?? t.issue!;
  const f = toFindings(raw, issue, names, model);
  t.findings = f;
  delete t.pending;
  await emit.artifact(t, 'Photo findings', findingsMarkdown(f));
  await emit.status(t, 'TASK_STATE_INPUT_REQUIRED', `Here is what I see in the photos on **${issue.key}**. Shall I post it to the ticket as an internal note? Reply **yes** to post, **no** to discard, or tell me what to correct.`);
}

const due = (t: TaskRec) => t.state === 'TASK_STATE_WORKING' && !!t.pending && Date.now() >= t.pending.nextAt && Date.now() >= t.pending.lockedUntil;

/**
 * One attempt at reading the photos. A worker cannot wait for minutes, so when Gemini is busy the
 * job is left in storage, and Jira's own polling for the answer starts the next attempt.
 */
async function advance(env: Env, t: TaskRec, emit: Emitter): Promise<void> {
  const p = t.pending!;
  p.lockedUntil = Date.now() + 60_000;
  p.tries++;
  await saveTask(env, t);
  try {
    const r = await inspectOnce(env, p.files, inspectionPrompt(t.source ?? t.issue!, p.names, p.correction));
    if ('raw' in r) { await finishInspection(t, emit, r.raw, p.names, r.model); return; }
    console.warn(`Gemini busy, attempt ${p.tries} of ${MAX_TRIES}: ${r.busy}`);
  } catch (e) {
    await emit.status(t, 'TASK_STATE_FAILED', `I could not finish the photo inspection: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  if (p.tries >= MAX_TRIES) { await emit.status(t, 'TASK_STATE_FAILED', 'Google Gemini stayed too busy to read the photos. Nothing was posted. Assign me again in a few minutes.'); return; }
  p.nextAt = Date.now() + RETRY_MS;
  p.lockedUntil = 0;
  await emit.status(t, 'TASK_STATE_WORKING', 'Gemini is busy right now. I keep trying, this can take a few minutes…');
}

/** A stored job whose worker was cut off, with nothing left to retry. */
async function failIfStale(env: Env, t: TaskRec): Promise<void> {
  if (t.state !== 'TASK_STATE_WORKING' || t.pending || Date.now() - Date.parse(t.at) < STALE_MS) return;
  await new Emitter(env, null).status(t, 'TASK_STATE_FAILED', 'The photo inspection was interrupted. Nothing was posted. Assign me again to start over.');
}

async function postFindings(env: Env, c: Caller, t: TaskRec, emit: Emitter, approver: string): Promise<void> {
  const f = t.findings!;
  const issue = t.source ?? t.issue!;
  await emit.status(t, 'TASK_STATE_WORKING', `Posting the findings to **${issue.key}**…`);
  const text = findingsNote(f, approver);
  // Service projects: an internal note (never visible to the customer). Other projects: a normal comment.
  let note = await jira(c, `/rest/servicedeskapi/request/${encodeURIComponent(issue.key)}/comment`, { method: 'POST', body: JSON.stringify({ body: text, public: false }) });
  let kind = 'an internal note';
  if (!note.ok) {
    console.log(`internal note not possible (${note.status}); posting a comment`);
    const doc = { type: 'doc', version: 1, content: text.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) };
    note = await jira(c, `/rest/api/3/issue/${encodeURIComponent(issue.id)}/comment`, { method: 'POST', body: JSON.stringify({ body: doc }) });
    kind = 'a comment';
  }
  if (!note.ok) throw new Error(`Jira answered ${note.status} when posting the findings.`);
  const prop = await jira(c, `/rest/api/3/issue/${encodeURIComponent(issue.id)}/properties/nexura.photoFindings`, { method: 'PUT', body: JSON.stringify({ ...f, approvedBy: approver, approvedAt: now() }) });
  if (!prop.ok) console.warn(`could not store nexura.photoFindings: ${prop.status}`);
  const extra = prop.ok ? ' Nexura will show them in its panel.' : '';
  if (t.source && t.issue) {
    // Leave a trace on the inspection work item too.
    const doc = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: `Findings approved by ${approver} and posted to ${issue.key}: ${f.summary}` }] }] };
    const r = await jira(c, `/rest/api/3/issue/${encodeURIComponent(t.issue.id)}/comment`, { method: 'POST', body: JSON.stringify({ body: doc }) });
    if (!r.ok) console.warn(`could not comment on ${t.issue.key}: ${r.status}`);
  }
  await emit.status(t, 'TASK_STATE_COMPLETED', `Posted the photo findings to **${issue.key}** as ${kind}.${extra}`);
}

/** The person replying in the chat: the user token belongs to them. */
async function displayName(c: Caller): Promise<string> {
  try {
    const r = await jira(c, '/rest/api/3/myself');
    return r.ok ? (((await r.json()) as { displayName?: string }).displayName ?? 'the quality engineer') : 'the quality engineer';
  } catch { return 'the quality engineer'; }
}

interface IncomingMessage { contextId?: string; parts?: { text?: string; data?: Record<string, unknown> }[] }

/** SendMessage / SendStreamingMessage: a new job, a reply to a paused task, or a plain chat message. */
async function onMessage(env: Env, c: Caller, rpcId: unknown, msg: IncomingMessage, emit: Emitter): Promise<unknown | null> {
  const text = (msg.parts ?? []).map((p) => p.text ?? '').join('\n').trim();
  const data = (msg.parts ?? []).find((p) => p.data)?.data as { userAccountId?: string; issue?: { id?: string; fields?: { key?: string; summary?: string; description?: string } } } | undefined;

  // A reply in an existing conversation.
  if (msg.contextId && !data?.issue) {
    const id = await env.TASKS.get(`ctx:${c.installationId}:${msg.contextId}`);
    const t = id ? await loadTask(env, id) : null;
    if (t && t.state === 'TASK_STATE_INPUT_REQUIRED' && t.findings) {
      try {
        if (isApproval(text)) await postFindings(env, c, t, emit, await displayName(c));
        else if (isRefusal(text)) await emit.status(t, 'TASK_STATE_COMPLETED', 'Understood. Nothing was posted to the ticket.');
        else await runInspection(env, c, t, emit, text);
      } catch (e) { await emit.status(t, 'TASK_STATE_FAILED', `I could not finish: ${e instanceof Error ? e.message : String(e)}`); }
      return null;
    }
  }

  // A new job from Jira (assignment, workflow column, @mention, manual trigger, automation).
  if (data?.issue?.id && data.issue.fields?.key) {
    const t: TaskRec = {
      id: uuid(), contextId: msg.contextId || uuid(), installationId: c.installationId, state: 'TASK_STATE_WORKING', text: '', at: now(), artifacts: [],
      issue: { id: String(data.issue.id), key: data.issue.fields.key, summary: data.issue.fields.summary ?? '', description: data.issue.fields.description ?? '' },
    };
    try { await runInspection(env, c, t, emit); } catch (e) { await emit.status(t, 'TASK_STATE_FAILED', `I could not finish the photo inspection: ${e instanceof Error ? e.message : String(e)}`); }
    return null;
  }

  // Plain chat with no work item: explain, as a single message.
  console.log('no work item in the message: answering as chat');
  return rpcResult(rpcId, { message: { role: 'ROLE_AGENT', messageId: uuid(), ...(msg.contextId ? { contextId: msg.contextId } : {}), parts: [{ text: 'I inspect the photos on a customer quality complaint. Assign a complaint to me (or move it to the Photo inspection column) and I will read the label and describe the defect, then ask you before I post anything.' }] } });
}

// ---------------- HTTP ----------------

async function verify(req: Request, env: Env): Promise<Caller | null> {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: 'forge/invocation-token', audience: env.APP_ARI });
    const app = (payload as JWTPayload & { app?: { id?: string; installationId?: string; apiBaseUrl?: string } }).app;
    if (!app?.apiBaseUrl || !app.installationId || (app.id && app.id !== env.APP_ARI)) return null;
    return { installationId: app.installationId, apiBaseUrl: app.apiBaseUrl, userToken: req.headers.get('x-forge-oauth-user') };
  } catch (e) {
    console.warn(`FIT rejected: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

function sse(ctx: ExecutionContext, work: (write: (obj: unknown) => Promise<void>) => Promise<void>): Response {
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter();
  const enc = new TextEncoder();
  // The answer is stored, so a listener that has gone away must not stop the work.
  const write = (obj: unknown) => w.write(enc.encode(`data: ${JSON.stringify(obj)}\n\n`)).catch(() => undefined);
  ctx.waitUntil(work(write).catch((e) => console.error(`stream work failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`)).finally(() => w.close().catch(() => undefined)));
  return new Response(readable, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/healthz') return new Response(null, { status: 204 });
    if (url.pathname !== '/a2a/json-rpc' || req.method !== 'POST') return new Response('Not found', { status: 404 });
    const caller = await verify(req, env);
    if (!caller) return new Response('Unauthorized', { status: 401 });

    let body: { id?: unknown; method?: string; params?: { id?: string; message?: IncomingMessage } };
    try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
    const { id: rpcId, method, params } = body;
    console.log(`${method} from installation ${caller.installationId.slice(-8)} userToken=${caller.userToken ? 'yes' : 'no'}`);
    console.log(`params: ${JSON.stringify(params, (k, v) => (k === 'description' && typeof v === 'string' ? `${v.slice(0, 60)}…` : v)).slice(0, 1500)}`);

    switch (method) {
      case 'SendStreamingMessage':
        return sse(ctx, async (write) => {
          const reply = await onMessage(env, caller, rpcId, params?.message ?? {}, new Emitter(env, rpcId, write));
          if (reply) await write(reply);
        });
      case 'SendMessage': {
        // Polling: answer with the task as soon as it exists; the rest is saved for GetTask.
        let resolveFirst: (v: unknown) => void = () => {};
        const first = new Promise((r) => (resolveFirst = r));
        const emit = new Emitter(env, rpcId, async (obj) => { resolveFirst(obj); });
        const done = onMessage(env, caller, rpcId, params?.message ?? {}, emit).then((reply) => { if (reply) resolveFirst(reply); });
        ctx.waitUntil(done);
        const firstObj = (await Promise.race([first, done.then(() => first)])) as { result?: { task?: unknown; statusUpdate?: { taskId: string } } };
        if (firstObj?.result?.statusUpdate) { const t = await loadTask(env, firstObj.result.statusUpdate.taskId); return json(rpcResult(rpcId, { task: t ? taskJson(t) : null })); }
        return json(firstObj);
      }
      case 'GetTask': {
        const t = params?.id ? await loadTask(env, params.id) : null;
        if (!t || t.installationId !== caller.installationId) return json(rpcError(rpcId, -32001, 'Task not found', 'TASK_NOT_FOUND'));
        await failIfStale(env, t);
        if (due(t)) ctx.waitUntil(advance(env, t, new Emitter(env, rpcId)));
        return json(rpcResult(rpcId, taskJson(t)));
      }
      case 'CancelTask': {
        const t = params?.id ? await loadTask(env, params.id) : null;
        if (!t || t.installationId !== caller.installationId) return json(rpcError(rpcId, -32001, 'Task not found', 'TASK_NOT_FOUND'));
        if (TERMINAL.includes(t.state)) return json(rpcError(rpcId, -32002, 'Task cannot be canceled', 'TASK_NOT_CANCELABLE'));
        t.state = 'TASK_STATE_CANCELED'; t.text = 'Canceled. Nothing was posted to the ticket.'; t.at = now();
        await saveTask(env, t);
        return json(rpcResult(rpcId, taskJson(t)));
      }
      case 'SubscribeToTask': {
        const t = params?.id ? await loadTask(env, params.id) : null;
        if (!t || t.installationId !== caller.installationId) return json(rpcError(rpcId, -32001, 'Task not found', 'TASK_NOT_FOUND'));
        if (TERMINAL.includes(t.state)) return json(rpcError(rpcId, -32004, 'Task is already finished', 'UNSUPPORTED_OPERATION'));
        await failIfStale(env, t);
        if (TERMINAL.includes(t.state)) return json(rpcError(rpcId, -32004, 'Task is already finished', 'UNSUPPORTED_OPERATION'));
        // Stay connected until something changes: closing at once makes Jira reconnect in a tight loop.
        return sse(ctx, async (write) => {
          await write(rpcResult(rpcId, { task: taskJson(t) }));
          let cur = t;
          for (let i = 0; i < 12 && cur.state === 'TASK_STATE_WORKING'; i++) {
            if (due(cur)) { await advance(env, cur, new Emitter(env, rpcId, write, false)); return; }
            await new Promise((r) => setTimeout(r, 2000));
            const next = await loadTask(env, cur.id);
            if (!next) return;
            if (next.at !== cur.at) { await write(rpcResult(rpcId, { task: taskJson(next) })); if (next.state !== 'TASK_STATE_WORKING') return; }
            cur = next;
          }
        });
      }
      default:
        return json({ jsonrpc: '2.0', id: rpcId, error: { code: -32601, message: 'Method not found' } });
    }
  },
};
