/** What the UI sees. Small, explicit, and never more certain than the ledger. */
import type { LedgerPromise } from '../db/mapping';

export interface PromiseView {
  id: string;
  state: string;
  stateLabel: string;
  stateReason: string;
  isPossible: boolean;
  quote: string;
  madeBy: string;
  madeAt: string;
  sourceType: string;
  sourceIssueKey: string;
  sourceUrl: string | null;
  customer: string | null;
  kind: string;
  promisedRaw: string;
  promisedDate: string | null;
  promisedVersion: string | null;
  derivation: string | null;
  target: { workItem: string | null; epic: string | null; version: string | null; resolution: string };
  evidence: { type: string; ref: string; before: string | null; after: string | null; at: string; actor: string | null }[];
  history: { at: string; from: string | null; to: string; reason: string; actor: string }[];
  extractor: string;
  confidence: number;
  /** How this ticket relates to the promise, when viewed from an issue. */
  role?: 'made_here' | 'depends_on_this' | 'depends_on_child' | 'asked_here';
}

export const STATE_LABEL: Record<string, string> = {
  open: 'On track',
  at_risk: 'At risk',
  broken: 'Broken',
  kept: 'Kept',
  resolved: 'Customer updated',
  needs_confirmation: 'Possible promise',
  dismissed: 'Not a promise',
};

export function toView(p: LedgerPromise, issueKey?: string): PromiseView {
  const role: PromiseView['role'] | undefined = issueKey
    ? p.sourceIssueKey === issueKey ? 'made_here' : p.target.workItemKey === issueKey ? 'depends_on_this' : 'depends_on_child'
    : undefined;
  return {
    id: p.id,
    state: p.state,
    stateLabel: STATE_LABEL[p.state] ?? p.state,
    stateReason: p.stateReason.text,
    isPossible: p.state === 'needs_confirmation',
    quote: p.quote,
    madeBy: p.madeBy,
    madeAt: p.madeAt,
    sourceType: p.sourceType,
    sourceIssueKey: p.sourceIssueKey,
    sourceUrl: p.sourceUrl ?? null,
    customer: p.customer.orgName ?? null,
    kind: p.promiseKind,
    promisedRaw: p.promisedBy.raw,
    promisedDate: p.promisedBy.date ?? null,
    promisedVersion: p.promisedBy.versionName ?? null,
    derivation: p.promisedBy.derivation ?? null,
    target: { workItem: p.target.workItemKey ?? null, epic: p.target.epicKey ?? null, version: p.target.versionId ?? null, resolution: p.targetResolution },
    evidence: p.evidence.map((e) => ({ type: e.type, ref: e.ref, before: e.before ?? null, after: e.after ?? null, at: e.at, actor: e.actor ?? null })),
    history: p.history.map((h) => ({ at: h.at, from: h.from, to: h.to, reason: h.reason.text, actor: h.actor })),
    extractor: p.extractor.model,
    confidence: p.extractor.confidence,
    ...(role ? { role } : {}),
  };
}
