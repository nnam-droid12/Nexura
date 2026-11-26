/**
 * Nexura core domain types. Everything here is plain data: the Forge app,
 * the eval harness and tests all speak these shapes.
 */

/** A calendar date with no time or zone, `YYYY-MM-DD`. All promise deadlines are civil dates in the site timezone. */
export type CivilDate = string;

export type SourceType = 'jsm_reply' | 'jira_comment' | 'confluence_note';

export type PromiseKind = 'date' | 'version' | 'quarter' | 'relative' | 'conditional';

export type PromiseState =
  | 'open'
  | 'at_risk'
  | 'broken'
  | 'kept'
  | 'resolved'
  | 'needs_confirmation'
  | 'dismissed';

export type TargetResolution = 'explicit_link' | 'same_issue' | 'graph_path' | 'unresolved';

export interface PromisedBy {
  /** Deadline as a civil date in the site timezone, when resolvable. */
  date?: CivilDate;
  versionId?: string;
  versionName?: string;
  /** e.g. `2027-Q1` */
  quarter?: string;
  /** The verbatim time/version expression, e.g. "by Friday", "in the 3.2 release". */
  raw: string;
  /** How precisely `date` reflects what was said. */
  precision?: 'day' | 'week' | 'month' | 'quarter' | 'half' | 'year' | 'version';
  /** Human-readable explanation of how `date` was derived, shown in the UI. */
  derivation?: string;
}

export interface PromiseTarget {
  workItemKey?: string;
  epicKey?: string;
  versionId?: string;
  goalId?: string;
}

export interface Customer {
  orgId?: string;
  orgName?: string;
  reporterAccountId?: string;
}

export interface Evidence {
  type:
    | 'fix_version_changed'
    | 'version_release_date_changed'
    | 'version_released'
    | 'version_released_without_fix'
    | 'due_date_changed'
    | 'parent_changed'
    | 'status_changed'
    | 'resolved_wont_do'
    | 'deadline_passed'
    | 'deadline_near'
    | 'work_done'
    | 'customer_updated'
    | 'manual';
  /** What object the evidence is about, e.g. `PROD-12` or `version:10002`. */
  ref: string;
  before?: string | null;
  after?: string | null;
  /** ISO instant the change happened. */
  at: string;
  /** accountId of whoever made the change, when known. */
  actor?: string;
}

export interface StateReason {
  code: string;
  /** One plain sentence, safe to show the user. Never contains claims beyond the evidence. */
  text: string;
}

export interface HistoryEntry {
  at: string;
  from: PromiseState | null;
  to: PromiseState;
  reason: StateReason;
  actor: string;
}

export interface Extractor {
  model: string;
  promptVersion: string;
  confidence: number;
}

export interface CustomerPromise {
  id: string;
  siteId: string;
  sourceType: SourceType;
  sourceIssueKey: string;
  sourceCommentId: string;
  sourceUrl?: string;
  quote: string;
  quoteOffsets: { start: number; end: number };
  madeBy: string;
  madeAt: string;
  customer: Customer;
  promiseKind: PromiseKind;
  promisedBy: PromisedBy;
  target: PromiseTarget;
  targetResolution: TargetResolution;
  state: PromiseState;
  stateReason: StateReason;
  evidence: Evidence[];
  ownerAccountId: string;
  history: HistoryEntry[];
  extractor: Extractor;
  createdAt: string;
  updatedAt: string;
}

/** A Jira version as Nexura needs to see it. */
export interface VersionInfo {
  id: string;
  name: string;
  projectKey?: string;
  releaseDate?: CivilDate | null;
  released: boolean;
  archived?: boolean;
}

/** Snapshot of a target work item, as fetched through the GraphPort. */
export interface WorkItemSnapshot {
  key: string;
  statusCategory: 'new' | 'indeterminate' | 'done';
  /** Jira resolution name, e.g. "Done", "Won't Do", "Duplicate". */
  resolution?: string | null;
  resolutionDate?: string | null;
  dueDate?: CivilDate | null;
  fixVersions: VersionInfo[];
  parentKey?: string | null;
  flagged?: boolean;
}
