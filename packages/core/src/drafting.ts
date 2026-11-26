/**
 * Customer update drafting. Template-first and evidence-bounded:
 * every date or version in the draft comes from the promise or its evidence.
 * Nexura only drafts; a human edits and sends.
 */
import { parseCivil } from './civil.js';
import { findTemporalExpressions } from './temporal.js';
import type { CivilDate, CustomerPromise } from './types.js';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function formatCivil(c: CivilDate): string {
  const { y, m, d } = parseCivil(c);
  return `${d} ${MONTH_NAMES[m - 1]} ${y}`;
}

export interface DraftInput {
  promise: Pick<CustomerPromise, 'quote' | 'madeAt' | 'state' | 'stateReason' | 'evidence' | 'promisedBy' | 'promiseKind'>;
  customerName?: string;
  agentName?: string;
  timeZone?: string;
}

export interface Draft {
  body: string;
  /** Dates/versions the draft is allowed to mention. Used by checkDraft for any edited or AI-polished version. */
  allowedFacts: string[];
  /** Which situation the template chose. */
  situation: 'cancelled' | 'new_date' | 'new_version' | 'no_new_date' | 'at_risk' | 'deadline_passed';
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function draftCustomerUpdate(input: DraftInput): Draft {
  const { promise } = input;
  const facts = new Set<string>();
  const greet = `Hi ${input.customerName?.trim() || 'there'},`;
  const told = `On ${formatCivil(promise.madeAt.slice(0, 10))} we told you: "${promise.quote.trim()}"`;
  facts.add(formatCivil(promise.madeAt.slice(0, 10)));
  if (promise.promisedBy.date) facts.add(formatCivil(promise.promisedBy.date));
  if (promise.promisedBy.versionName) facts.add(promise.promisedBy.versionName);

  const latest = [...promise.evidence].reverse().find((e) => e.type !== 'customer_updated' && e.type !== 'manual');
  const code = promise.stateReason.code;
  let situation: Draft['situation'];
  let middle: string;

  if (code === 'target_cancelled') {
    situation = 'cancelled';
    middle = "I want to be upfront with you: that work is no longer planned, so we won't be able to deliver it as promised. I'm sorry about that.";
  } else if (promise.state === 'at_risk') {
    situation = 'at_risk';
    const by = promise.promisedBy.date ? ` by ${formatCivil(promise.promisedBy.date)}` : '';
    middle = `I want to give you an early heads-up that this is at risk. We're still working toward it and I'll confirm where we stand${by}.`;
  } else if (code === 'deadline_passed') {
    situation = 'deadline_passed';
    middle = "I'm sorry, we didn't meet that date and the work isn't finished yet. We don't have a confirmed new date yet.";
  } else if (latest?.after && ISO_DAY.test(latest.after)) {
    situation = 'new_date';
    facts.add(formatCivil(latest.after));
    middle = `I want to be upfront with you: the plan has changed, and that date no longer holds. The current plan has it landing by ${formatCivil(latest.after)}.`;
  } else if (latest?.type === 'fix_version_changed' && latest.after && latest.after !== 'no version') {
    situation = 'new_version';
    const m = /^(.+?)(?: \((\d{4}-\d{2}-\d{2})\))?$/.exec(latest.after.split(',')[0]!.trim())!;
    facts.add(m[1]!);
    if (m[2]) facts.add(formatCivil(m[2]));
    middle = `I want to be upfront with you: the plan has changed. It's now planned for ${m[1]}${m[2] ? `, currently scheduled for ${formatCivil(m[2])}` : ''}.`;
  } else {
    situation = 'no_new_date';
    middle = "I want to be upfront with you: the plan has changed, and that timeline no longer holds. We don't have a confirmed new date yet.";
  }

  const close = situation === 'at_risk'
    ? 'Thanks for your patience.'
    : "I'll keep you posted the moment anything changes. Sorry for the change of plans, and thanks for your patience.";
  const sign = input.agentName?.trim() ? `\n\n${input.agentName.trim()}` : '';
  return {
    body: `${greet}\n\n${told}\n\n${middle}\n\n${close}${sign}`,
    allowedFacts: [...facts],
    situation,
  };
}

/**
 * Post-check for any edited or AI-polished draft: every time/version expression
 * outside the quoted original promise must be one of the allowed facts.
 * Returns the offending expressions (empty = OK).
 */
export function checkDraft(body: string, quote: string, allowedFacts: string[]): string[] {
  const withoutQuote = body.split(quote.trim()).join(' ');
  const allowed = allowedFacts.map((f) => f.toLowerCase());
  return findTemporalExpressions(withoutQuote)
    .map((s) => s.raw)
    .filter((raw) => !allowed.some((f) => raw.toLowerCase().includes(f) || f.includes(raw.toLowerCase().replace(/^(?:by|in|on|for|the)\s+/, ''))));
}
