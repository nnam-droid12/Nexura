# Progress log

## Environment
| Item | Value |
|---|---|
| Node | v24.22.3 ✅ (nvm-windows: `nvm use 24.22.3` in an admin shell) |
| Forge CLI | 16.0.0 ✅ |
| Dev site URL | https://one-atlas-vvvj.atlassian.net (`one-atlas-vvvj`) ✅ active |
| Dev site expiry | **2027-02-24** |
| Developer Space | `nexura-space` |
| Nexura app | `nexura` `ca4be5b9-3225-4f7e-8956-84e364a814dc`, installed in Jira (development), Runs-on-Atlassian eligible. Page: https://one-atlas-vvvj.atlassian.net/jira/apps/ca4be5b9-3225-4f7e-8956-84e364a814dc/3577f7bb-f7e2-4a1b-8c56-9e81caff654f |
| Installation link | Sharing with anyone (Jira). See README "Install". Regenerate after each production deploy if the console asks. |
| Probe app | `nexura-probe` `f59e3f0b-bdff-4a21-b6a4-d52b3e648822`, installed in Jira (development) |
| Forge from Claude's shell | works in **PowerShell** (not Git Bash) after `forge login` in the VS Code terminal |

## Done
- 2026-11-25: repo initialised, `.gitignore`, `docs/PLAN.md` written after checking current Forge docs.
- 2026-11-25: Node 24.22.3 + Forge CLI 16.0.0 working. Gotcha: this machine uses **nvm-windows**, where the nodejs.org installer has no effect. Use `nvm install 24` then `nvm use <ver>` (admin shell).

- 2026-11-26: Phase 1 spikes run headlessly via the probe web trigger. Results are in docs/SPIKES.md (trigger latency 0.3–3.4 s, SQL ~30 ms, Haiku extraction 1.5 s / $0.0011, TWG user-only).

- 2026-11-26: TWG asUser echo OK (operation names must be `company_operation`). Raw Cypher refused, so persisted queries are needed. Rovo agent end-to-end OK.
- 2026-11-26: **packages/core** (pure TS, 174 tests, CI green): ADF→text with offset map; tz-aware temporal grammar/resolver (weekdays, EOW/EOM/EOQ, quarters, halves, months, explicit and slash dates, "in N days", versions, "next release", vague → abstain); deterministic pre-filter (internal author, public, commitment ∧ time/version per non-question sentence); verifier (verbatim quote, author, code-parsed deadline, conditional/hedged/negated → confirm, target priority explicit → linked → same issue); state machine (cancelled / moved version / released-without-fix / version slipped / plan later than promise / deadline passed → broken; kept; at_risk window + flagged; sticky human states; history and evidence).

- 2026-11-26: Phase 1 complete. Admin page confirms the "Expose tools to MCP-compatible apps" toggle and an admin-controlled "AI models" toggle (so rules-only fallback is mandatory).
- 2026-11-26: core engine complete, **199 tests**, CI green: extractor port (prompt extract-v1 via forced tool call, defensive parser, REPLAY by text hash, rules-only, LLM→rules fallback), comment pipeline, changelog normalisation (toString-omission gotcha, add/remove fix-version items) + impact selectors, evidence-bounded drafting with a fact post-check. Bugs caught by tests on recorded Haiku output: the model's `promisedByRaw: "we"` and the deadline-less "we'll look into it" are now neutralised by code.

- 2026-11-26: **Forge app** (app/): 5 triggers → 3 queues/consumers, hourly re-check, Forge SQL ledger (promises, processed_comments, activity), Jira REST GraphPort adapter (asApp), Forge LLM extractor with rules fallback, resolvers (issue promises, inbox, customers, draft, send-as-user with explicit confirm + fact check, scan, re-check, settings, purge), live issue panel (UI Kit + Realtime + poll). Typechecks; `forge lint` clean. Not deployed yet: needs `forge register` (terms acceptance is interactive).
- 2026-11-26: **Seed** (scripts/seed): idempotent, --reset/--break/--restore. 25 JSM requests across 3 fictional orgs, 13 product items, versions 3.2/3.3/3.4. Hero = epic "Bulk export v2" (Q1) with 3 customer promises from 2 agents. A scenario guard test runs every seeded reply through the real pipeline; on its first run it caught 2 grammar gaps (fixed).

- 2026-11-26: **Nexura deployed + installed.** Verified on the site: install → migrate queue → 3 tables created; comment by an app → trigger → queue → consumer → pre-filter `not_internal_author` in ~5 s. (The bundler consumes the workspace `@nexura/core` fine; the app tsconfig must not set noEmit.)

- 2026-11-26: **Seeded** (ENGS-30…54, PLAT-33510…33522). 25 replies → 10 sent to the LLM, 15 screened out at $0 (60%), 11 promises recorded. All 4 traps ignored (look-into-it, internal note, past tense, question). Miss: ENGS-40 "we can offer … in H1": the deploy bundled a **stale core build** from before that grammar fix. Fixed with `npm run deploy` (rebuilds core first); ENGS-40 needs a "Rescan comments".
- 2026-11-26: **HERO VERIFIED LIVE.** PLAT-33510 due 2027-03-12 → 2027-05-21 at 13:24:04.9; at 13:24:09.9 the impact consumer had marked ENGS-30/31/32 (Northwind, Acme, Brightline) **broken**: "The epic PLAT-33510 due date is now 2027-05-21, after the promised 2027-03-31." Restoring the date un-broke all three in 4 s.

- 2026-11-26: **UI**: Nexura page (inbox/customers/activity/settings), "Why?" graph (UI Kit Modal + <Frame> Custom UI; bridge Modal is Custom-UI-only). Verified by the user on the site, including sending an update (ENGS-34).
- 2026-11-26: **Nexura speaks in Jira** (verified live): internal notes on support tickets (recorded / broken with recommended actions / at risk / back on track / ask-for-missing / broken-at-birth coach) and a PM impact comment on the changed epic; idempotent (hashed KVS keys), per-kind settings.
- 2026-11-26: **Rovo**: Nexura agent (prompt file, starters, icon), 6 actions (list, customer ledger, check-before-reply, deterministic what-if, stats, draft), promise-keeper rovo:skill, rovo:mcp server. Actions only return tickets the user can see. 239 tests.

- 2026-11-26: Items 3/6/8/5: follow-up "Now tracking" after a link (verified live), @Nexura / assign-to-Nexura promise review, one-click demo scenario in Settings, "Promises" issue-context badge, JQL property (nexuraBroken etc.), Teamwork Graph persisted queries in the Why? graph (registration script pending user run), weekly personal data reporting + PRIVACY.md. Production deployed; sharing enabled.

- 2026-11-30: **Dedicated demo world**: Orbit Support (ORBS, JSM) + Orbit Platform (ORB, software); old ENGS/PLAT demo data reset, ledger purged, watched projects = ORBS, ORB. Seeded: 25 requests → 11 replies with 12 promises, 4 traps ignored, 14/25 screened out without AI. Hero verified on ORB-1: 3 promises broken 8 s after the move, then restored (demo starts on track).

- 2026-12-01: **Promise brief** (FleetOps-style inbound): a customer emails Orbit Support from Gmail; JSM creates the request; Nexura matches the question to the customer's recorded promises (deterministic token overlap) and posts an internal brief within seconds (verified live, ORBS-28: matched the broken Q1 export promise). Replies are drafted and sent on the customer's own request, so they go back by email. Teamwork Graph persisted queries live (goal "Enterprise-ready data exports" shown in Why?); Preview API intermittency handled with retries, warm-up and a last-good cache.
- 2026-12-02: **Zero-cost**: Atlassian billed USD 0.02 for Forge LLM usage (no free tier). Deterministic rules extraction v2 is now the default (clause splitting, confidence scoring; clear promises recorded directly, hedged/vague ones need confirmation). Forge LLM is optional. Probe app uninstalled (delete in console). 290 tests.

## Next
- User checks: notes on ENGS-30/31/32 + PM comment on PLAT-33510; Rovo Nexura agent; Studio "Work items" surface for the agent.
- Then: 3 ask/teammate polish, 6 demo-scenario loader, 8 assignable/@mention, 5 Teamwork Graph connector + glance + JQL property, 10 video; screenshot OCR spike; eval harness; Marketplace.

## Blockers
- None.

## Decisions (and why)
- **Teamwork Graph is asUser-only** (measured). Triggers use the Jira REST GraphPort adapter, and UI/Rovo/MCP use TWG.
- **No web triggers in the production app**: they forfeit Runs on Atlassian eligibility.
- **Forge LLM Haiku 5.5** in an async consumer for extraction. Rovo for interactive surfaces (billed to the customer org, not us).
- **Doc differences from the brief** are recorded in `docs/PLAN.md §1`. Highlights: the action module is `action` (not `rovo:action`). Structured LLM output uses forced tool calls (no `response_format`). Teamwork Graph needs persisted Cypher queries. `app.rovo` metadata becomes mandatory 2027-01-05.
- **Hexagonal core** in `packages/core`, so the app and the eval harness run identical decision code.
- **Date ambiguity policy:** resolve to the latest reasonable deadline ("by March" → 31 Mar, "next Friday" → Friday of next calendar week), so Nexura never calls a promise broken early. Anything unpinnable → needs_confirmation.
- **The model proposes only quote / raw span / conditional / confidence.** Kind, deadline, target and state are code.
- **Hero children carry no own dates**, so they inherit the epic's plan (the state machine uses item due date / fix version first, epic due date as fallback).
- **Promise ids = commentId + quote offset**: at-least-once queue delivery is idempotent.
- **Forge SQL** for the ledger (confirmed in spike 6: 34 ms insert, 25 ms indexed select).

## 2026-12-03
- Removed the v1 promise features (tabs, triggers, Rovo actions, skill, Forge LLM, Teamwork Graph view, JQL properties, public-Jira evaluation) and dropped their tables. The last commit that has them is 6c27e64.
- The Nexura page now has two tabs: Automotive Quality Escapes and Settings. The ticket panel is named Nexura Quality.
- Open: Teamwork Graph needs rebuilding on the quality data to compete for that bonus prize.
- Escape map: complaint, raw material, suspect lots and places from the register, plus company goals from the Teamwork Graph. Not yet checked in the browser.

## 2026-12-04: Teamwork Graph goals at risk (dev 9.0.0)
- Two new persisted queries: `goalPeers` (goals the complaint contributes to + other work items on them) and `taskPeople` (linked work items + assigned people). Keys in `app/src/twg-queries.json`.
- `service/goals.ts` combines them (as the user) with Nexura's register; used by the map (goal → "same goal" nodes, people in the footer), the panel ("Company goals at risk") and the new Rovo action / MCP tool `goals-at-risk`.
- New scope `read:graph:user:atlassian` (major version 9.0.0, install upgraded on one-atlas-vvvj).
- Email request type workflow in KCQ now has In progress ("Start work" from any status), so non-safety email complaints move to In progress.

## 2026-12-07: Line-stop countdown

- `packages/core/src/quality/linestop.ts`: reads the customer's stock cover ("one shift of good stock", "2 days of stock", "300 good brackets left") and usage ("1,200 per day") from the complaint, works out when their line runs out of good parts (working days only), and compares it with the ways good parts can get there: a clean shipment already on the way, a sort crew at the plant, clean stock from our warehouse, a fresh production run. States: safe, tight (< 4 h to spare), miss, stopped, unknown (asks the customer only when they hinted at a line stop or gave usage).
- Settings: sort crew hours, sort rate, truck hours, production hours.
- Shown first in the Nexura panel, in the brief note, and in the Rovo `escape-brief` (`lineStopCountdown`). Demo complaint now says "about one shift of good stock … uses 1,200 per day": result is "tight", sort crew with 2 h to spare, ASN-30430 too late.
- Deployed 9.5.0 to development (Runs on Atlassian eligible). Tests: `packages/core/test/linestop.test.ts`.

## 2026-12-07: Agent crew, cost of poor quality, Assets lots, portal tracker, living 8D page

1. **Agent crew** (`app/src/service/crew.ts`, `packages/core/src/quality/drafts.ts`): each containment task has a draft built from the register (customer containment reply, carrier hold, sort instruction, mill-cert request, line checklist, CS1 plan, safety escalation). Assign the task to the Nexura Quality Agent: it calls `draft-containment-step`, may reword (figures checked by `unknownNumbers`), `submit-containment-draft` posts it on the task, labels `nexura-awaiting-approval`, moves it to an approval/in-progress status. A person approves (task panel button, or "approve" to the agent → `approve-containment-draft`, Rovo confirms): the customer reply is posted on the complaint as that person (JSM emails it); internal drafts are issued on the task; task closed. Agents only work in ordinary spaces: set the containment task space (`actions=KEY` bootstrap or settings).
2. **Cost of poor quality** (`packages/core/src/quality/cost.ts`): scrap (part unitCost), customer complaint fee, sort labour, premium freight, suspect stock at risk, customer line-stop charge per minute (committed when the line will stop, per hour of delay when tight). Panel tiles, brief, Rovo brief `costOfPoorQuality`, stats `knownCost`. Demo: Halden £750 fee, £850/min line stop; 7741-B £3.85.
3. **Assets lots** (`app/src/service/assets-link.ts`): settings button creates the "Suspect lots" Assets field and adds it to complaint screens; the admin sets its Assets scope once (schema Nexura Quality, objectType = "Production Lot"). Each analysis fills it with the suspect lots → Jira's object graph. Needs scope manage:jira-configuration (10.0.0).
4. **Portal tracker** (`jiraServiceManagement:portalRequestDetail`, `app/src/service/portal.ts`): customer sees containment steps, sort progress, 8D deadlines and when good parts reach their line; only their own facts, never costs or other customers.
5. **Living 8D page** (`packages/core/src/quality/report.ts`, `app/src/service/report.ts`): Confluence added as optional product (11.0.0, installed on Confluence in dev). First publish as the engineer; Nexura rewrites it on analysis, milestones, 8D edits and approvals; remote link on the complaint. Caveat: Marketplace multi-product listings must be paid.

## 2026-12-15: Own register import, demo date refresh

- **Register import** (`packages/core/src/quality/importer.ts`, `app/src/service/register.ts`, Settings > Your register): customers, parts, lots, shipments and stock from CSV (comma, semicolon or tab). Files are recognised by headings (common ERP names accepted); all rows are checked and nothing is saved while any is wrong. Source `import` sits beside `demo`. Limit: 3,000 rows / 330 KB per import. Imported data is not published to Assets yet (that button publishes the demo world).
- Example files: Brightwell Castings (fictional foundry), `exampleRegisterCsv()`; write them to disk with `node scripts/demo/make-register.mjs <folder>`.
- One shipment can carry several suspect lots: one intercept task per ASN, naming every lot.
- **Refresh demo dates** button; an emailed complaint does not re-date the demo, so press it first. Skip ahead only works for demo customers.
- Bootstrap steps: `refresh`, `importtest` (verified live on 13.10.0), `workflow` (read-only list of transitions and validators).
- KCQ has no 8D gate on any transition (checked 2026-12-15). Add it in the workflow editor, then re-run `KCQ:workflow`.
- 63 core tests.
