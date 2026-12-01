# Phase 1 — feasibility spikes

All spikes run from **one throwaway app**, [`spikes/probe`](../spikes/probe) (`nexura-probe`, id `f59e3f0b-…8822`), installed in Jira on `one-atlas-vvvj.atlassian.net` (development env).
It is driven **headlessly** through a secret-guarded web trigger ([`src/drive.js`](../spikes/probe/src/drive.js)). That trigger makes real Jira changes as the app, so the triggers fire, and it also runs the SQL/LLM/TWG probes. The UI Kit runner page ("Apps → Nexura Probe") runs the same probes **as the user**.

Legend: 🧪 measured on the dev site (2026-11-26) · 📄 from docs · ⏳ needs a human in the browser

## Summary

| # | Question | Answer | Design consequence |
|---|---|---|---|
| 1 | Teamwork Graph | 🧪 **asUser works** (echo 536 ms). **asApp doesn't exist.** Raw Cypher is refused (`CypherQueryAccessDenied`), so we use **persisted queries via `customQuery`**. Operation names must be `company_operation`. | Triggers do impact analysis through **Jira REST** (`JiraRestGraph` adapter). TWG powers the **user-facing** traversals: graph view, Rovo/MCP actions, the panel. Both sit behind `GraphPort`. |
| 2 | Triggers | 🧪 **All needed events fire. Delivery latency 0.3–3.4 s (median ≈0.5 s)** across 13 events. | The hero "within seconds" moment is real. Polling is only a fallback. |
| 3 | AI extraction | 🧪 Forge LLM `claude-haiku-5-5` with a forced tool call: **1.48 s, 807 in / 269 out tokens ≈ $0.0011 per candidate comment.** | Use Forge LLM in an async consumer. Rovo can't be invoked from a trigger. |
| 4 | Rovo agent + action | 🧪 **Works.** Rovo Chat → *Nexura Probe* agent → `probe-list-promises` action → Forge SQL. It quoted the stored row exactly. | Agent answers only from action data, as designed. |
| 5 | `rovo:mcp` | 🧪 deployed. **Rovo Studio lists the agent and the tool "List probe promises"** (Agents → Nexura Probe → Tools). 🧪 Admin toggle confirmed: *Connected apps → nexura-probe → Tools → "Expose tools to MCP-compatible apps"* (off by default). | Same `action` modules serve agent and MCP. |
| 6 | Storage | 🧪 **Forge SQL: migration on install OK, insert 34 ms, indexed select 25 ms, `IN (…)` target fan-out OK.** | **Decision: Forge SQL.** |

---

## 1. Teamwork Graph
- 🧪 `api.asApp()` has **no** `requestTeamworkGraph` method ("not available on asApp()"). As documented, it's `asUser()` only, so **it can't run inside product triggers or scheduled triggers**, because no user is present.
- 📄 GraphQL wraps Cypher. **New apps can't use raw `cypherQuery`.** They need curated queries or persisted queries registered in TWG Labs Query Builder (teamwork-graph.atlassian.com/query-builder) by an app contributor.
- 📄 Scopes per object type. We request `read:graph:{issue,project,version}:jira` and `read:graph:{user,team,goal,project}:atlassian`. **No JSM customer-organization type/scope exists.**
- 🧪 JSM orgs via REST (`/rest/servicedeskapi/organization`, needs `manage:servicedesk-customer`): 3 seeded orgs (`atlassian.enterprises`, `Campbell Lake Freight Inc`, `Bancly Inc`).
- 🧪 Jira REST traversal (parent / fixVersions / issuelinks / assignee / status category) works as the app: 200 OK.
- 📄 **Writing into the graph:** the `graph:connector` module with `@forge/teamwork-graph` `graph.setObjects`, scopes `write/read/delete:object:jira`. → Phase 4: model each promise as a graph object linked to its issue and customer.
- 🧪 `asUser().requestTeamworkGraph` from a UI resolver **works** (HTTP 200, 593 ms / 300 ms). The first attempt was rejected: **every operation must be named `[company]_[operation]`** (company ≥3 chars, operation ≥4, ≤100 total), e.g. `query nexura_echoProbe { … }`. Renamed → `echo` returned `"Hello Nexura"` in **536 ms**.
- 🧪 Raw Cypher as user is refused: `CypherQueryAccessDenied` — *"The cypherQuery field is restricted and not available to this client. Use a persisted query via customQuery instead."* → Phase 4: register persisted queries (promise → issue → epic → version/goal) in TWG Labs Query Builder and call them via `customQuery(queryKey, queryParams)`.

**Architecture:** `GraphPort` gets two adapters. `JiraRestGraph` (asApp) serves triggers and the scheduled re-check. `TeamworkGraph` (asUser) serves UI, Rovo and MCP. Where a user is present we prefer TWG, because it reaches goals, teams and projects across products. In triggers, the impact query is bounded: changed issue → children via `parent = KEY` JQL → promises `WHERE target_key IN (…)`.

## 2. Triggers (🧪 recorded payloads)
| Action (as app) | Event received | Latency |
|---|---|---|
| add comment | `avi:jira:commented:issue` | 3.4 s (first, cold start) |
| edit comment | `avi:jira:commented:issue` **and** `avi:jira:updated:issue` (changelog field `Comment`) | 0.6 / 0.5 s |
| set fix version | `updated:issue`, changelog `Fix Version: → Alpha` | 0.8 s |
| change fix version | changelog: two items, `→ Beta` added and `Alpha →` removed | 0.7 s |
| set due date | changelog `duedate: → 2026-12-18 00:00:00.0` | 0.5 s |
| move to Done | changelog `resolution: → Done`, `status: To Do → Done` (+ `associatedStatuses`) | 0.5 s |
| create version | `avi:jira:created:version` `{id,name,releaseDate,released}` | 0.6 s |
| change release date | `avi:jira:updated:version` | 0.3 s |
| release version | `updated:version` **and** `released:version` | 0.5 s |
| delete comment | `avi:jira:deleted:comment` | 0.4 s |

Payload notes (they change the code):
- **Changelog items *omit* `fromString`/`toString` keys when they are null.** Reading `item.toString` then returns the built-in `Object.prototype.toString`. → Always read `Object.hasOwn(item,'toString') ? item.toString : null`.
- A fix-version change shows up as **separate add and remove items**, not one `from → to` item. → Reconstruct before/after sets from the item list.
- Comment events carry **`comment.jsdPublic`** (true/false). → Public JSM replies vs internal notes are distinguishable directly from the payload.
- Every payload has `selfGenerated`, `atlassianId`, `timestamp`, `context`, `contextToken`, `permissions`.
- Releasing a version emits both `updated` and `released` → handlers must be **idempotent**.
- Goals/Atlassian-project target-date events: none in the Jira events reference → goals only via TWG (user-present), or cut (it's 2nd in the cut order).
- 📄 Scheduled triggers: `fiveMinute | hour | day | week`. The hourly probe trigger is deployed (first run ≈5 min after deploy).

## 3. AI extraction (🧪)
Input: *"…The export bug is fixed in the 3.2 release, and we'll have the SSO workaround to you by Friday. We'll also look into the dashboard slowness."*
- `claude-haiku-5-5` with a forced tool call `record_promises`: finish `tool_use`, valid JSON, **1,480 ms**, **807 in / 269 out tokens**.
- Pricing (📄 Nov 2026): Haiku 5.5 = $0.50 per 1M input, $2.50 per 1M output → **$0.0011 per candidate comment**, ≈ **$1.07 per 1,000 candidates**. With a pre-filter pass rate of ~10%, that's **≈ $0.11 per 1,000 comments**. No free LLM quota.
- **Quality, and why the design matters:** the model returned **three** promises, including *"We'll also look into the dashboard slowness"* (conf 0.6), which is a classic non-promise with no time or version. It also misused `promisedByRaw` (returned `"we"`). The deterministic pre-filter (needs commitment language **and** a time/version expression) and verifier drop this. Prompt v1 must define the fields precisely.
- Rovo: agents are user-invoked, and there's no programmatic invocation from a trigger. 📄 Rovo credits bill the customer org, not us, so Rovo is a good fit for the *interactive* surfaces (agent Q&A, drafting on request).
- **Decision:** Forge LLM (Haiku 5.5) in an **async consumer**, forced-tool JSON, cached by `commentId + textHash`. REPLAY fixtures for CI/judges.

## 4. Rovo agent + action
- Deployed `rovo:agent` "Nexura Probe" with action `probe-list-promises` (reads SQL). Lint and deploy OK.
- 🧪 Asked *"What promises are in the ledger?"* → the agent returned the single row (quote *"This will ship in Q1."*, Acme Health, SUP-1, open, id). Without selecting the agent, default Rovo searched Confluence/Jira and found nothing. → **In the demo, invoke the Nexura agent explicitly.**

## 5. `rovo:mcp`
- Deployed `rovo:mcp` "Nexura Probe MCP" exposing `probe-list-promises`, with `app.rovo` metadata present.
- 🧪 Rovo Studio: agent page shows "Rovo Agent by nexura-probe", Knowledge: "Forge agents built with code don't use typical knowledge sources", Tools: *List probe promises*, starters as in the manifest.
- 🧪 admin.atlassian.com → Apps → Sites → one-atlas-vvvj → Connected apps → nexura-probe → **View app details → Tools → "Expose tools to MCP-compatible apps" (Disabled) → Enable tools**. The warning reads: *"Enabling this gives access to perform any action the app is capable of, on behalf of users."* → **Nexura's MCP tools stay read-only** (GET actions), so enabling is low-risk for admins. External-client test is deferred to Phase 4 with the real app. Then admin.atlassian.com → Apps → Sites → one-atlas-vvvj → Connected apps → nexura-probe → enable tools. After that, I connect Claude Code to `https://mcp.atlassian.com/forge/f59e3f0b-bdff-4a21-b6a4-d52b3e648822` (OAuth in browser).

## 6. Storage — decision: Forge SQL (🧪)
- Migration runs on the `avi:forge:installed:app` / `upgraded:app` trigger. `migrationRunner` is idempotent and the second run was a no-op.
- Insert **34 ms**. Select by `(customer_org, state)` with ORDER BY **25 ms**. `WHERE target_key IN (?,?,?)` works.
- Why not KVS: every screen is a multi-filter, sorted query (customer × state × owner × due window), and impact fan-out is `target IN (…)`. In KVS each of those is a hand-maintained index.
- Limits to respect: 128 MiB dev / 1 GiB prod, SELECT 5 s timeout, no FKs, one statement per query. Adding `sql` (like `llm`) is a **major version bump**, so add both before Marketplace submission.

## Teamwork Graph in production use (2026-12-01)
- Persisted queries registered in TWG Labs Query Builder (the REST registration endpoint returned 401 with a classic API token). The query-builder parameter must be renamed from `parameter1` to the `$name` used in the Cypher.
- Relationship names verified live: `jira_work_item_has_child_jira_work_item`, `jira_work_item_contributes_to_atlassian_goal` (ORB-1 → goal "Enterprise-ready data exports").
- 🧪 From the graph view (asUser customQuery) the API **intermittently** returns "User is not permitted to query this organization" (~16 of 20 calls on 2026-12-01). Successful calls return the goal correctly. Mitigation: 3 attempts per call, warm-up when the modal opens, and a 60-min last-good cache per work item, with Jira REST as the final fallback. The view never flickers between answers.

## Other platform findings
- 🧪 The same admin page has **"Access to Atlassian-hosted AI models" (Enabled, can be disabled by the admin)**. → Nexura must run **rules-only** when LLM access is off: detect the failure, fall back to deterministic extraction, and label promises "possible, confirm?". The page also says 'Some details are hidden because sharing is disabled' → enable distribution in the developer console before judging.
- 🧪 **`timeoutSeconds` is only allowed on consumer and scheduledTrigger functions** (lint error otherwise). → Long work goes through queues.
- 🧪 **Web triggers make the app lose "Runs on Atlassian" eligibility** (lint: "RoA trust signal loss"). → **The production Nexura app must not use web triggers**, so it keeps the RoA badge (a Marketplace trust signal). The driver lives in the probe only.
- 🧪 `"type": "module"` in `package.json` breaks the default import of `@forge/resolver` in the Forge bundler. Leave it unset.
- 🧪 The new `/rest/api/3/search/jql` rejects unbounded JQL (400) and needs a restriction such as `project = X`.
- Demo site has a **`customer_service` project "TALLY – Tally Customer Service"** alongside **"TD – Tally Dev"** (software), plus 11 JSM service desks. → good support ↔ product pairing for the seeded demo.
- Probe side effects on demo data: PLAT-1 got fix version *Beta* and due date 2026-12-18 (status reset to To Do). A released version "Nexura Probe 0.1" was created in PLAT. Harmless, and cleaned up by the seeder's `--reset` later.
