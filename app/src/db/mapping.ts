/** Pure row ⇄ domain mapping (unit-tested without Forge). */
import type { CustomerPromise, PromiseKind, PromiseState, SourceType, TargetResolution } from '@nexura/core';

export interface PromiseRow {
  id: string;
  source_type: string;
  source_issue_key: string;
  source_project_key: string | null;
  source_comment_id: string;
  source_url: string | null;
  quote: string;
  quote_start: number | null;
  quote_end: number | null;
  made_by: string | null;
  made_at: string | null;
  customer_org_id: string | null;
  customer_org_name: string | null;
  reporter_account_id: string | null;
  promise_kind: string | null;
  promised_date: string | null;
  promised_version_id: string | null;
  promised_version_name: string | null;
  promised_quarter: string | null;
  promised_raw: string | null;
  promised_precision: string | null;
  promised_derivation: string | null;
  target_work_item: string | null;
  target_epic: string | null;
  target_version: string | null;
  target_goal: string | null;
  target_resolution: string | null;
  state: string;
  state_code: string | null;
  state_text: string | null;
  owner_account_id: string | null;
  extractor_model: string | null;
  prompt_version: string | null;
  confidence: number | null;
  reasons_json: string | null;
  evidence_json: string | null;
  history_json: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/** A ledger promise plus the verifier's reasons (why it needs confirmation, etc.). */
export type LedgerPromise = CustomerPromise & { sourceProjectKey?: string; reasons: string[] };

export const COLUMNS: (keyof PromiseRow)[] = [
  'id', 'source_type', 'source_issue_key', 'source_project_key', 'source_comment_id', 'source_url', 'quote', 'quote_start', 'quote_end',
  'made_by', 'made_at', 'customer_org_id', 'customer_org_name', 'reporter_account_id', 'promise_kind', 'promised_date', 'promised_version_id',
  'promised_version_name', 'promised_quarter', 'promised_raw', 'promised_precision', 'promised_derivation', 'target_work_item', 'target_epic',
  'target_version', 'target_goal', 'target_resolution', 'state', 'state_code', 'state_text', 'owner_account_id', 'extractor_model',
  'prompt_version', 'confidence', 'reasons_json', 'evidence_json', 'history_json', 'created_at', 'updated_at',
];

const n = <T>(v: T | undefined): T | null => (v === undefined ? null : v);
const s = (v: string | null | undefined): string | undefined => (v == null || v === '' ? undefined : v);
const parse = <T>(json: string | null, fallback: T): T => {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
};

export function toRow(p: LedgerPromise): PromiseRow {
  return {
    id: p.id,
    source_type: p.sourceType,
    source_issue_key: p.sourceIssueKey,
    source_project_key: n(p.sourceProjectKey),
    source_comment_id: p.sourceCommentId,
    source_url: n(p.sourceUrl),
    quote: p.quote,
    quote_start: p.quoteOffsets.start,
    quote_end: p.quoteOffsets.end,
    made_by: p.madeBy,
    made_at: p.madeAt,
    customer_org_id: n(p.customer.orgId),
    customer_org_name: n(p.customer.orgName),
    reporter_account_id: n(p.customer.reporterAccountId),
    promise_kind: p.promiseKind,
    promised_date: n(p.promisedBy.date),
    promised_version_id: n(p.promisedBy.versionId),
    promised_version_name: n(p.promisedBy.versionName),
    promised_quarter: n(p.promisedBy.quarter),
    promised_raw: p.promisedBy.raw.slice(0, 255),
    promised_precision: n(p.promisedBy.precision),
    promised_derivation: n(p.promisedBy.derivation)?.slice(0, 255) ?? null,
    target_work_item: n(p.target.workItemKey),
    target_epic: n(p.target.epicKey),
    target_version: n(p.target.versionId),
    target_goal: n(p.target.goalId),
    target_resolution: p.targetResolution,
    state: p.state,
    state_code: p.stateReason.code,
    state_text: p.stateReason.text.slice(0, 512),
    owner_account_id: p.ownerAccountId,
    extractor_model: p.extractor.model,
    prompt_version: p.extractor.promptVersion,
    confidence: p.extractor.confidence,
    reasons_json: JSON.stringify(p.reasons),
    evidence_json: JSON.stringify(p.evidence),
    history_json: JSON.stringify(p.history),
    created_at: p.createdAt,
    updated_at: p.updatedAt,
  };
}

export function fromRow(r: PromiseRow): LedgerPromise {
  const p: LedgerPromise = {
    id: r.id,
    siteId: '',
    sourceType: r.source_type as SourceType,
    sourceIssueKey: r.source_issue_key,
    sourceCommentId: r.source_comment_id,
    quote: r.quote,
    quoteOffsets: { start: r.quote_start ?? 0, end: r.quote_end ?? 0 },
    madeBy: r.made_by ?? '',
    madeAt: r.made_at ?? '',
    customer: {},
    promiseKind: (r.promise_kind ?? 'date') as PromiseKind,
    promisedBy: { raw: r.promised_raw ?? '' },
    target: {},
    targetResolution: (r.target_resolution ?? 'unresolved') as TargetResolution,
    state: r.state as PromiseState,
    stateReason: { code: r.state_code ?? '', text: r.state_text ?? '' },
    evidence: parse(r.evidence_json, []),
    ownerAccountId: r.owner_account_id ?? '',
    history: parse(r.history_json, []),
    extractor: { model: r.extractor_model ?? '', promptVersion: r.prompt_version ?? '', confidence: r.confidence ?? 0 },
    createdAt: r.created_at ?? '',
    updatedAt: r.updated_at ?? '',
    reasons: parse(r.reasons_json, []),
  };
  if (s(r.source_project_key)) p.sourceProjectKey = r.source_project_key!;
  if (s(r.source_url)) p.sourceUrl = r.source_url!;
  if (s(r.customer_org_id)) p.customer.orgId = r.customer_org_id!;
  if (s(r.customer_org_name)) p.customer.orgName = r.customer_org_name!;
  if (s(r.reporter_account_id)) p.customer.reporterAccountId = r.reporter_account_id!;
  if (s(r.promised_date)) p.promisedBy.date = r.promised_date!;
  if (s(r.promised_version_id)) p.promisedBy.versionId = r.promised_version_id!;
  if (s(r.promised_version_name)) p.promisedBy.versionName = r.promised_version_name!;
  if (s(r.promised_quarter)) p.promisedBy.quarter = r.promised_quarter!;
  if (s(r.promised_precision)) p.promisedBy.precision = r.promised_precision as NonNullable<CustomerPromise['promisedBy']['precision']>;
  if (s(r.promised_derivation)) p.promisedBy.derivation = r.promised_derivation!;
  if (s(r.target_work_item)) p.target.workItemKey = r.target_work_item!;
  if (s(r.target_epic)) p.target.epicKey = r.target_epic!;
  if (s(r.target_version)) p.target.versionId = r.target_version!;
  if (s(r.target_goal)) p.target.goalId = r.target_goal!;
  return p;
}
