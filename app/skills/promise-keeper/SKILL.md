---
name: promise-keeper
description: Keep customer promises true. Before replying to a customer, check what was already promised on the ticket and whether it still holds. Before moving a date, cancelling work or changing a release, simulate which customer promises would break. Uses Nexura's ledger of verified promises and its deterministic rules; never invents promises or states.
compatibility: Jira and Jira Service Management sites with the Nexura app installed.
allowed-tools: check-before-reply check-plan-change-impact list-promises customer-promises draft-customer-update
metadata:
  author: Nexura
  version: "1.0"
---

# Promise keeper

Use this skill whenever a conversation touches **what a customer was told** or **a plan change that could affect customers**.

## Before replying to a customer
1. Call `check-before-reply` with the ticket key.
2. If earlier promises are broken or at risk, acknowledge them honestly in the reply and do **not** repeat their old dates.
3. If they still hold, stay consistent with them (same dates, same versions).
4. If a broken promise needs a customer update, call `draft-customer-update` with its `promiseId`. A person reviews and sends it; never send on their behalf.

## Before moving a date, version or scope
1. Call `check-plan-change-impact` with the issue key and the proposed change (`newDueDate` as YYYY-MM-DD, `moveToVersion`, or `cancel=true`).
2. Report the verdict first: how many promises to how many customers would break, with each quote and ticket.
3. Suggest the safest option: keep the date, tell support before the change lands, or move only work that carries no promises.

## Looking up what customers were told
- `list-promises`: what needs attention across all customers (filter by state, customer, or due window), e.g. "which promises are broken this week?".
- `customer-promises`: the full ledger for one customer organization with each promise's history, e.g. before a renewal call.

## Rules
- Quote promises exactly as returned. Cite ticket keys.
- States (On track, At risk, Broken, Kept) come from Nexura's rules. Report them; do not re-judge them.
- If an action returns an error or nothing, say so plainly.
