/**
 * What Nexura writes into Jira, as ADF. Pure builders; the app posts them.
 *  - recorded:  "Promise recorded • by Nexura" (internal note on the support ticket)
 *  - confirm:   asks the promise maker for what is missing (@mention)
 *  - coach:     the promise contradicts the plan the moment it is made
 *  - broken / at risk: what happened + numbered recommended actions
 *  - recovered: back on track
 *  - pm:        on the changed epic/issue: which customer promises this change broke
 * Every sentence is built from ledger fields and evidence; nothing is invented.
 */
import { formatCivil } from './drafting.js';
import type { CustomerPromise } from './types.js';

// ---------------- tiny ADF kit ----------------
export type AdfInline = Record<string, unknown>;
export type AdfBlock = Record<string, unknown>;
export const t = (text: string, marks?: { type: string; attrs?: Record<string, unknown> }[]): AdfInline => ({ type: 'text', text, ...(marks ? { marks } : {}) });
export const strong = (text: string) => t(text, [{ type: 'strong' }]);
export const em = (text: string) => t(text, [{ type: 'em' }]);
export const link = (text: string, href: string) => t(text, [{ type: 'link', attrs: { href } }]);
export const mention = (accountId: string) => ({ type: 'mention', attrs: { id: accountId } });
export const p = (...content: AdfInline[]): AdfBlock => ({ type: 'paragraph', content });
export const panel = (panelType: 'info' | 'note' | 'warning' | 'error' | 'success', ...content: AdfBlock[]): AdfBlock => ({ type: 'panel', attrs: { panelType }, content });
export const ol = (...items: AdfInline[][]): AdfBlock => ({ type: 'orderedList', content: items.map((c) => ({ type: 'listItem', content: [p(...c)] })) });
export const ul = (...items: AdfInline[][]): AdfBlock => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [p(...c)] })) });
export const doc = (...content: AdfBlock[]) => ({ type: 'doc', version: 1, content });

/** Plain text of an ADF tree (for tests and logs). */
export function adfPlain(node: unknown): string {
  const n = node as { type?: string; text?: string; attrs?: { id?: string }; content?: unknown[] };
  if (!n) return '';
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'mention') return `@${n.attrs?.id ?? ''}`;
  const inner = (n.content ?? []).map(adfPlain).join('');
  return ['paragraph', 'listItem'].includes(n.type ?? '') ? `${inner}\n` : inner;
}

// ---------------- shared phrasing ----------------
export type NotePromise = Pick<CustomerPromise, 'id' | 'quote' | 'madeBy' | 'madeAt' | 'customer' | 'promisedBy' | 'target' | 'state' | 'stateReason' | 'evidence' | 'sourceIssueKey' | 'sourceUrl'> & { reasons?: string[] };

export interface NoteLinks {
  /** Base site URL, e.g. https://acme.atlassian.net */
  site?: string | null;
  /** URL of the Nexura page (inbox). */
  nexura?: string | null;
}

const issueLink = (key: string, links: NoteLinks): AdfInline => (links.site ? link(key, `${links.site}/browse/${key}`) : t(key));

export function promisedPhrase(p: NotePromise): string {
  const date = p.promisedBy.date ? formatCivil(p.promisedBy.date) : null;
  if (p.promisedBy.versionName) return `version ${p.promisedBy.versionName}${date ? ` (${date})` : ''}`;
  if (date) return `${date}, from “${p.promisedBy.raw}”`;
  return `“${p.promisedBy.raw}”`;
}

function dependsOn(p: NotePromise, links: NoteLinks): AdfInline[] {
  const out: AdfInline[] = [];
  if (p.target.workItemKey && p.target.workItemKey !== p.sourceIssueKey) out.push(issueLink(p.target.workItemKey, links));
  if (p.target.epicKey) { if (out.length) out.push(t(' → epic ')); else out.push(t('epic ')); out.push(issueLink(p.target.epicKey, links)); }
  if (p.promisedBy.versionName) { out.push(t(out.length ? ' · ' : '')); out.push(t(`release ${p.promisedBy.versionName}`)); }
  return out.length ? out : [t('this ticket')];
}

const STATE_WORD: Record<string, string> = { open: 'On track', at_risk: 'At risk', broken: 'Broken', needs_confirmation: 'Possible promise', kept: 'Kept', resolved: 'Customer updated', dismissed: 'Not a promise' };
const who = (p: NotePromise) => p.customer.orgName ?? 'the customer';
const when = (iso: string) => formatCivil(iso.slice(0, 10));

// ---------------- 1. recorded ----------------
export function recordedNote(promises: NotePromise[], links: NoteLinks = {}) {
  const items = promises.map((pr) => [
    em(`“${pr.quote}”`), t(' — '), strong(who(pr)), t(` · promised ${promisedPhrase(pr)} · depends on `), ...dependsOn(pr, links), t(' · '), strong(STATE_WORD[pr.state] ?? pr.state),
  ]);
  return doc(panel('info',
    p(strong(promises.length === 1 ? 'Promise recorded' : `${promises.length} promises recorded`), t(' • by Nexura')),
    ul(...items),
    p(t('Nexura watches the plan behind '), t(promises.length === 1 ? 'this promise' : 'these promises'), t(' and will warn this ticket the moment it changes.'), ...(links.nexura ? [t(' '), link('Open Nexura', links.nexura)] : [])),
  ));
}

// ---------------- 4. ask for what is missing ----------------
export function confirmNote(pr: NotePromise, links: NoteLinks = {}) {
  const r = new Set(pr.reasons ?? []);
  const ask: AdfInline[] = r.has('target_unresolved')
    ? [t('Which work item does it depend on? Link it to this ticket and Nexura will watch it.')]
    : [...r].some((x) => x.startsWith('date_'))
      ? [t('When should the customer expect it? Add a date or a version in a follow-up, or confirm it in the Promises panel.')]
      : [t('If the customer will read this as a commitment, click '), strong('Confirm promise'), t(' in the Promises panel and Nexura will track it.')];
  const why = r.has('hedged') ? 'the wording is hedged' : r.has('negated') ? 'it is phrased as a negative' : r.has('target_unresolved') ? 'it is not clear which work it depends on' : [...r].some((x) => x.startsWith('date_')) ? 'the timing is not specific' : 'the wording is soft';
  return doc(panel('note',
    p(strong('Possible promise'), t(' • by Nexura')),
    p(mention(pr.madeBy), t(' you told '), strong(who(pr)), t(': '), em(`“${pr.quote}”`), t(`. Nexura is not tracking it yet because ${why}.`)),
    p(...ask),
  ));
}

// ---------------- 9. coach: contradicted at birth ----------------
export function coachNote(pr: NotePromise, links: NoteLinks = {}) {
  return doc(panel('warning',
    p(strong('Heads-up: this promise already conflicts with the plan'), t(' • by Nexura')),
    p(mention(pr.madeBy), t(' you just told '), strong(who(pr)), t(': '), em(`“${pr.quote}”`), t(`. Promised: ${promisedPhrase(pr)}.`)),
    p(strong('The plan says otherwise: '), t(pr.stateReason.text)),
    ol(
      [t('Correct the reply before the customer relies on it, or')],
      [t('ask the owner of '), ...dependsOn(pr, links), t(' to confirm the date.')],
    ),
  ));
}

// ---------------- 2. broken / at risk / recovered ----------------
export function changeNote(pr: NotePromise, links: NoteLinks = {}, change?: { actor?: string | null; cause?: string[] }) {
  const latest = [...pr.evidence].reverse().find((e) => e.type !== 'customer_updated');
  const by: AdfInline[] = change?.actor && change.actor !== 'nexura' && change.actor !== 'jira' && !change.actor.startsWith('user')
    ? [t(' Changed by '), mention(change.actor), ...(latest?.at ? [t(` on ${when(latest.at)}.`)] : [t('.')])]
    : [];
  const draftHint: AdfInline[] = [t('Review and send the update Nexura drafted ('), strong('Promises panel → Draft customer update'), t(').')];
  if (pr.state === 'broken') {
    return doc(panel('error',
      p(strong('Promise broken'), t(' • by Nexura')),
      p(t(`On ${when(pr.madeAt)} we told `), strong(who(pr)), t(': '), em(`“${pr.quote}”`), t(`. Promised: ${promisedPhrase(pr)}.`)),
      p(strong('What changed: '), t(pr.stateReason.text), ...by),
      p(strong('Recommended actions:')),
      ol(
        draftHint,
        [t('Ask the owner of '), ...dependsOn(pr, links), t(' for a firm new date if the draft has none.')],
        [t('If there is a workaround, offer it in the same update.')],
      ),
      ...(links.nexura ? [p(link('See why it broke in Nexura', links.nexura))] : []),
    ));
  }
  if (pr.state === 'at_risk') {
    return doc(panel('warning',
      p(strong('Promise at risk'), t(' • by Nexura')),
      p(t('We told '), strong(who(pr)), t(': '), em(`“${pr.quote}”`), t(`. Promised: ${promisedPhrase(pr)}.`)),
      p(strong('Why: '), t(pr.stateReason.text), ...by),
      p(strong('Recommended actions:')),
      ol(
        [t('Check with the owner of '), ...dependsOn(pr, links), t(' whether the date still holds.')],
        [t('If it may slip, give the customer an early heads-up. '), ...draftHint],
      ),
    ));
  }
  return doc(panel('success',
    p(strong('Back on track'), t(' • by Nexura')),
    p(t('The promise to '), strong(who(pr)), t(' '), em(`“${pr.quote}”`), t(' is on track again. '), t(pr.stateReason.text), ...by),
  ));
}

// ---------------- 4. PM: impact on the changed issue ----------------
export function pmImpactNote(changedKey: string, broken: NotePromise[], links: NoteLinks = {}, change?: { actor?: string | null; cause?: string[] }) {
  const customers = new Set(broken.map((b) => who(b))).size;
  const items = broken.map((b) => [strong(who(b)), t(' — '), em(`“${b.quote}”`), t(` (promised ${promisedPhrase(b)}) on `), issueLink(b.sourceIssueKey, links)]);
  const cause = change?.cause?.length ? ` (${change.cause.join('; ')})` : '';
  return doc(panel('warning',
    p(strong(`This change broke ${broken.length} customer promise${broken.length === 1 ? '' : 's'}`), t(` to ${customers} customer${customers === 1 ? '' : 's'} • by Nexura`)),
    p(...(change?.actor && !['nexura', 'jira'].includes(change.actor) ? [mention(change.actor), t(' ')] : []), t(`The latest change to ${changedKey}${cause} moved the plan past what these customers were told:`)),
    ul(...items),
    p(t('Support has been alerted on each ticket with a drafted update. If the new date is not final yet, tell support so the update says so.'), ...(links.nexura ? [t(' '), link('Open Nexura', links.nexura)] : [])),
  ));
}

// ---------------- 3. follow-up: now tracking after the missing link was added ----------------
export function trackingNote(pr: NotePromise, links: NoteLinks = {}) {
  return doc(panel('success',
    p(strong('Now tracking'), t(' • by Nexura')),
    p(t('Thanks. The promise to '), strong(who(pr)), t(' '), em(`“${pr.quote}”`), t(' now depends on '), ...dependsOn(pr, links), t('.')),
    p(strong(`Status: ${STATE_WORD[pr.state] ?? pr.state}. `), t(pr.stateReason.text)),
  ));
}

// ---------------- 8. @mention / assignment: a promise review of this ticket ----------------
export function reviewNote(
  issueKey: string,
  onTicket: NotePromise[],
  otherForCustomer: NotePromise[],
  links: NoteLinks = {},
  askedBy?: string | null,
) {
  const active = onTicket.filter((x) => x.state !== 'dismissed');
  const all = [...new Map([...active, ...otherForCustomer].map((x) => [x.id, x])).values()];
  const brokenOnes = all.filter((x) => x.state === 'broken');
  const riskOnes = all.filter((x) => x.state === 'at_risk');
  const trouble = [...brokenOnes, ...riskOnes];
  const keysOf = (xs: NotePromise[]) => [...new Set(xs.map((x) => x.sourceIssueKey))].join(', ');
  const customer = active[0]?.customer.orgName ?? otherForCustomer[0]?.customer.orgName ?? null;
  const line = (x: NotePromise, showTicket: boolean): AdfInline[] => [
    strong(STATE_WORD[x.state] ?? x.state), t(' — '), em(`“${x.quote}”`), t(` (promised ${promisedPhrase(x)})`),
    ...(showTicket ? [t(' on '), issueLink(x.sourceIssueKey, links)] : []),
    ...(x.state === 'broken' || x.state === 'at_risk' ? [t('. '), t(x.stateReason.text)] : []),
  ];
  const blocks: AdfBlock[] = [
    p(strong(`Promise review of ${issueKey}`), t(' • by Nexura')),
    p(...(askedBy ? [mention(askedBy), t(' ')] : []), t(active.length
      ? `${active.length} promise${active.length === 1 ? '' : 's'} recorded on this ticket${customer ? ` to ${customer}` : ''}:`
      : 'No promises are recorded on this ticket yet.')),
  ];
  if (active.length) blocks.push(ul(...active.map((x) => line(x, false))));
  const others = otherForCustomer.filter((x) => x.sourceIssueKey !== issueKey && x.state !== 'dismissed');
  if (others.length) {
    blocks.push(p(t(`Other open promises to ${customer ?? 'this customer'}:`)));
    blocks.push(ul(...others.slice(0, 8).map((x) => line(x, true))));
  }
  const advice: string[] = [];
  if (brokenOnes.length) {
    const n = brokenOnes.length;
    advice.push(`${n} earlier promise${n === 1 ? ' no longer holds' : 's no longer hold'} (${keysOf(brokenOnes)}). Acknowledge ${n === 1 ? 'it' : 'them'} honestly and do not repeat the old date${n === 1 ? '' : 's'}; a drafted update is ready in the Promises panel on ${n === 1 ? 'that ticket' : 'those tickets'}.`);
  }
  if (riskOnes.length) {
    const n = riskOnes.length;
    advice.push(`${n} promise${n === 1 ? ' is' : 's are'} at risk (${keysOf(riskOnes)}): check ${n === 1 ? 'it' : 'them'} before promising anything that depends on ${n === 1 ? 'it' : 'them'}.`);
  }
  if (!advice.length) {
    advice.push(active.length || others.length
      ? 'Everything promised still holds. Stay consistent with the dates above.'
      : 'Nothing to stay consistent with yet. If you promise a date or a release, Nexura will track it.');
  }
  blocks.push(p(strong('Before you reply: '), t(advice.join(' '))));
  if (links.nexura) blocks.push(p(link('Open Nexura', links.nexura)));
  return doc(panel(trouble.length ? 'warning' : 'info', ...blocks));
}

// ---------------- inbound: a customer asks about a commitment ----------------
export interface BriefMatch { promise: NotePromise; matchedOn: string[] }

export function briefNote(
  customer: string | null,
  matches: BriefMatch[],
  openForCustomer: NotePromise[],
  links: NoteLinks = {},
) {
  const who = customer ?? 'This customer';
  if (!customer) {
    return doc(panel('note',
      p(strong('Promise brief'), t(' • by Nexura')),
      p(t('This customer seems to be asking about a commitment, but they are not in a customer organization yet, so Nexura cannot check what they were promised.')),
      p(strong('Next step: '), t('add the reporter to their organization in this service project; Nexura will then brief you on their promises.')),
    ));
  }
  if (!matches.length) {
    const blocks: AdfBlock[] = [
      p(strong('Promise brief'), t(' • by Nexura')),
      p(t(`${who} seems to be asking about a commitment, but no recorded promise matches this message.`)),
    ];
    const open = openForCustomer.filter((x) => x.state !== 'dismissed').slice(0, 6);
    if (open.length) {
      blocks.push(p(t(`Open promises to ${who}:`)));
      blocks.push(ul(...open.map((x) => [strong(STATE_WORD[x.state] ?? x.state), t(' — '), em(`“${x.quote}”`), t(` (promised ${promisedPhrase(x)}) on `), issueLink(x.sourceIssueKey, links)])));
    }
    blocks.push(p(strong('Next step: '), t('if something was promised outside Jira (a call, an email), confirm it in your reply with a date or release, and Nexura will track it from then on.')));
    return doc(panel('info', ...blocks));
  }
  const worst = matches.some((m) => m.promise.state === 'broken') ? 'broken' : matches.some((m) => m.promise.state === 'at_risk') ? 'at_risk' : 'open';
  const lead = matches[0]!.promise;
  const items = matches.slice(0, 5).map((m) => {
    const x = m.promise;
    return [
      strong(STATE_WORD[x.state] ?? x.state), t(' — '), em(`“${x.quote}”`),
      t(` — promised ${promisedPhrase(x)}, on ${when(x.madeAt)} by `), mention(x.madeBy), t(' on '), issueLink(x.sourceIssueKey, links),
      ...(x.state === 'broken' || x.state === 'at_risk' ? [t('. '), t(x.stateReason.text)] : []),
      t(` (matched on: ${m.matchedOn.slice(0, 4).join(', ')})`),
    ];
  });
  const actions: AdfInline[][] = worst === 'broken'
    ? [
        [t('Answer honestly: the promise no longer holds. Nexura has drafted the reply: '), strong('Promises panel on this ticket → Draft customer update'), t(`. It goes to ${who} as a reply here, and marks the promise on `), issueLink(lead.sourceIssueKey, links), t(' as customer updated.')],
        [t('Ask the owner of '), ...dependsOn(lead, links), t(' for a firm new date if the draft has none.')],
        [t('Do not repeat the old date in your reply.')],
      ]
    : worst === 'at_risk'
      ? [
          [t('Check with the owner of '), ...dependsOn(lead, links), t(' that the date still holds before replying.')],
          [t('If it may slip, say so now rather than confirming the old date.')],
        ]
      : [
          [t(`Reply that it is still on track for ${promisedPhrase(lead)}, as promised.`)],
          [t('Stay consistent: do not give a different date than the one already promised.')],
        ];
  return doc(panel(worst === 'broken' ? 'error' : worst === 'at_risk' ? 'warning' : 'success',
    p(strong('Promise brief'), t(' • by Nexura')),
    p(t(`${who} is asking about a commitment. Nexura found ${matches.length === 1 ? 'the promise' : `${matches.length} matching promises`}:`)),
    ul(...items),
    p(strong('Recommended:')),
    ol(...actions),
    ...(links.nexura ? [p(link('Open Nexura', links.nexura))] : []),
  ));
}
