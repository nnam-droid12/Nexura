/**
 * Turn raw Jira trigger payloads into a normalised plan change, and decide which
 * ledger rows a change can affect. Shapes are taken from payloads recorded by the
 * Phase-1 probe (docs/SPIKES.md §2).
 */

/**
 * A raw changelog item. Typed as a plain record on purpose: its keys include `toString`,
 * which collides with Object.prototype. Known keys: field, fieldId, from, to, fromString, toString.
 */
export type ChangelogItem = Readonly<Record<string, unknown>>;

export interface Ref { id: string | null; name: string | null }

export interface IssueChange {
  issueKey: string;
  fixVersions?: { added: Ref[]; removed: Ref[] };
  dueDate?: { from: string | null; to: string | null };
  status?: { from: string | null; to: string | null };
  resolution?: { from: string | null; to: string | null };
  parent?: { from: string | null; to: string | null };
  /** True when anything Nexura cares about changed. */
  relevant: boolean;
}

/**
 * Read a key only if the item actually has it. Changelog items OMIT null keys, and
 * `item.toString` would otherwise return Object.prototype.toString (seen on the dev site).
 */
function own(item: ChangelogItem, key: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(item, key)) return null;
  const v = item[key];
  return typeof v === 'string' && v !== '' ? v : null;
}

const day = (v: string | null) => (v ? v.slice(0, 10) : null);

const FIX_VERSION = new Set(['fixversions', 'fix version', 'fix versions']);
const PARENT = new Set(['issueparentassociation', 'parent', 'epic link', 'parent link']);

export function normaliseIssueChange(issueKey: string, items: ChangelogItem[] | null | undefined): IssueChange {
  const change: IssueChange = { issueKey, relevant: false };
  for (const item of items ?? []) {
    const field = (own(item, 'fieldId') ?? own(item, 'field') ?? '').toLowerCase();
    const label = (own(item, 'field') ?? '').toLowerCase();
    const from = own(item, 'from');
    const to = own(item, 'to');
    const fromS = own(item, 'fromString');
    const toS = own(item, 'toString');
    if (FIX_VERSION.has(field) || FIX_VERSION.has(label)) {
      change.fixVersions ??= { added: [], removed: [] };
      // Jira reports a version change as separate add/remove items.
      if (to || toS) change.fixVersions.added.push({ id: to, name: toS });
      if (from || fromS) change.fixVersions.removed.push({ id: from, name: fromS });
    } else if (field === 'duedate' || label === 'duedate' || label === 'due date') {
      change.dueDate = { from: day(fromS ?? from), to: day(toS ?? to) };
    } else if (field === 'status' || label === 'status') {
      change.status = { from: fromS, to: toS };
    } else if (field === 'resolution' || label === 'resolution') {
      change.resolution = { from: fromS, to: toS };
    } else if (PARENT.has(field) || PARENT.has(label)) {
      change.parent = { from: fromS ?? from, to: toS ?? to };
    }
  }
  change.relevant = !!(change.fixVersions || change.dueDate || change.status || change.resolution || change.parent);
  return change;
}

/** Which ledger rows a change can touch. The app turns this into one SQL query. */
export interface ImpactSelector {
  workItemKeys: string[];
  epicKeys: string[];
  versionIds: string[];
}

export function impactOfIssueChange(change: IssueChange): ImpactSelector {
  const versionIds = new Set<string>();
  for (const r of [...(change.fixVersions?.added ?? []), ...(change.fixVersions?.removed ?? [])]) if (r.id) versionIds.add(r.id);
  return {
    workItemKeys: [change.issueKey],
    // An issue that is an epic: promises on its children carry epicKey = this key.
    epicKeys: [change.issueKey],
    versionIds: [...versionIds],
  };
}

export function impactOfVersionChange(versionId: string): ImpactSelector {
  return { workItemKeys: [], epicKeys: [], versionIds: [versionId] };
}

/** Human summary of a change for evidence ("fixVersion 3.2 → 3.4"). */
export function describeIssueChange(change: IssueChange): string[] {
  const out: string[] = [];
  if (change.fixVersions) {
    const rm = change.fixVersions.removed.map((r) => r.name ?? r.id).join(', ') || '—';
    const add = change.fixVersions.added.map((r) => r.name ?? r.id).join(', ') || '—';
    out.push(`fix version ${rm} → ${add}`);
  }
  if (change.dueDate) out.push(`due date ${change.dueDate.from ?? '—'} → ${change.dueDate.to ?? '—'}`);
  if (change.status) out.push(`status ${change.status.from ?? '—'} → ${change.status.to ?? '—'}`);
  if (change.resolution) out.push(`resolution ${change.resolution.from ?? '—'} → ${change.resolution.to ?? '—'}`);
  if (change.parent) out.push(`parent ${change.parent.from ?? '—'} → ${change.parent.to ?? '—'}`);
  return out;
}
