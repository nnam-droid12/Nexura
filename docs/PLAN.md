# Nexura — Engineering Plan

> *Never break a promise you didn't know you made.*
> Codegeist 2026 · Apps for Business Teams · bonus targets: Rovo Agents, MCP, Teamwork Graph, Marketplace.
> Deadline **2026-12-22 12:00 PST** — we submit **2026-12-21**.

Principle: **AI proposes, code proves, rules decide.**

---

## 1. Docs check (2026-11-25) — where the brief vs. current Forge docs differ

| Brief says | Current docs say | Decision |
|---|---|---|
| `rovo:mcp` | Exists, **Preview** (fully supported). Keys: `key`, `name` (≤30 chars), `tools[]` = action keys (≤50). Max one per app. External clients use `https://mcp.atlassian.com/forge/<appId>` with OAuth 2.1, and an admin enables it per site under *Admin → Apps → Sites → Connected apps*. CLI ≥ 13.3.0. From **2027-01-05** `app.rovo` metadata is mandatory. | Use it. Add `app.rovo` metadata now so we're not caught out. |
| `rovo:skill` | Exists, **Preview**. `source.dir` must contain `SKILL.md`, and `name` must match the dir name. `dependencies.tools` = our own action keys. It is attached to an agent through `rovo:agent.skills`. | Ship one: `skills/promise-keeper/SKILL.md`. Also reuse it as the open-source `skill/skill.md` for third-party agents. |
| `rovo:action` | The module is called **`action`** (shared by Rovo agents and MCP). It has `actionVerb`, `inputs`, and `function`. | Use `action`. |
| Teamwork Graph `requestTeamworkGraph` | **Preview**, available to all. Backend `api.asUser().requestTeamworkGraph(gql, vars, …)`, frontend `@forge/bridge`. GraphQL wraps Cypher. **New apps can't send raw `cypherQuery`.** They must use curated or **persisted Cypher queries** registered in TWG Labs Query Builder. Scopes are needed for *every* object type traversed (e.g. `read:graph:user:atlassian`, `read:graph:team:atlassian`, …). A missing scope returns empty results silently. | Spike 1 must confirm we can persist queries for our app id. `GraphPort` with a Jira REST implementation as a fallback, from day one. |
| "comment created" trigger | `avi:jira:commented:issue` fires on create **and edit**. Also `avi:jira:deleted:comment`. Restricted (internal) comments need `read:restricted-comment-event:jira`. | Treat edit as re-extract (idempotent by commentId). Delete → purge promises (privacy). |
| Plan-change triggers | `avi:jira:updated:issue` with changelog `fromString`/`toString` for `fixVersions`, `duedate`, `status`, `resolution`, `IssueParentAssociation`. Versions: `avi:jira:{created,updated,released,unreleased,moved,merged,deleted}:version`. | All available. Goals/Projects target-date events: unknown → spike 2. |
| Forge LLM, "structured JSON" | `@forge/llm` is **GA**, billed with no free quota. `chat({model, messages, tools, tool_choice})`. **No `response_format`**: structured output goes through a forced tool call (`tool_choice: {function}`) with a JSON-schema `parameters`. Models include `claude-haiku-5-5`, `claude-sonnet-5-5`, … Adding the `llm` module is a **major version** bump that needs admin approval. | Extraction = forced tool call on `claude-haiku-5-5` (cheap, fast). Sonnet is a config option. Add the `llm` module early so the major bump happens before the Marketplace submission. |
| "within seconds" live updates | Product events give no delivery SLA (community reports range from seconds to minutes). | Hero demo: the event usually lands in seconds. Mitigations: a Realtime push to the UI, light polling as a fallback, and a "Re-check now" button that runs the same impact analysis synchronously. |
| Runtime | `nodejs24.x`, arm64 in current templates. | Use it. |

## 2. Repository layout

```
Nexura/
├─ package.json               # npm workspaces: packages/*, app, eval, scripts/seed
├─ tsconfig.base.json
├─ .github/workflows/ci.yml   # lint · typecheck · test on every push
├─ packages/
│  └─ core/                   # PURE TypeScript, zero Forge deps — shared by app + eval
│     └─ src/
│        ├─ types.ts          # Promise, Evidence, StateReason, GraphPort, …
│        ├─ adf.ts            # ADF → plain text + offset map
│        ├─ prefilter.ts      # deterministic commitment × time/version gate
│        ├─ dates.ts          # deterministic, tz-aware promise-date resolution
│        ├─ verifier.ts       # quote-verbatim, internal author, target, date
│        ├─ targets.ts        # target resolution priority chain
│        ├─ stateMachine.ts   # open/at_risk/broken/kept/resolved — pure
│        ├─ impact.ts         # change event → affected promises (via GraphPort)
│        ├─ drafting.ts       # evidence-bounded update template (+ optional LLM polish)
│        └─ extractor/        # prompt v1, JSON schema, ReplayExtractor, LlmExtractor iface
├─ app/                       # the Forge app
│  ├─ manifest.yml
│  ├─ src/
│  │  ├─ triggers/            # commented, deleted:comment, updated:issue, version events, scheduled
│  │  ├─ adapters/            # ForgeSqlLedger, JiraRestGraph, TeamworkGraph, ForgeLlmExtractor, Clock
│  │  ├─ resolvers/           # UI bridge resolvers
│  │  ├─ actions/             # Rovo/MCP action handlers (thin over core + ledger)
│  │  └─ realtime.ts
│  ├─ skills/promise-keeper/SKILL.md
│  └─ static/graph-view/      # Custom UI (only the graph view)
│     # UI Kit frontends in app/src/frontend/*: issue panel, inbox, ledger, settings
├─ skill/skill.md             # open-source skill for Claude/Cursor/Codex via MCP
├─ scripts/seed/              # idempotent demo-site seeder (--reset), env-var creds
├─ eval/                      # offline harness on Apache Jira, reuses packages/core
│  ├─ download/  label/  run/  REPORT.md
│  └─ data/sample/            # small anonymised committed sample (raw/ is gitignored)
├─ spikes/                    # throwaway Phase-1 spikes
└─ docs/  PLAN.md PROGRESS.md SPIKES.md VIDEO_SCRIPT.md DEVPOST.md architecture.md
```

**Hexagonal core.** Everything that decides anything lives in `packages/core` as pure functions over plain data. The Forge app supplies four ports: `LedgerPort` (storage), `GraphPort` (Teamwork Graph ↔ Jira REST), `ExtractorPort` (Forge LLM ↔ Replay fixtures), and `Clock`. The eval harness supplies the same ports backed by Apache data. As a result, the app and the eval run the same code, and the reported numbers describe the shipped product.

## 3. Module inventory (manifest, to verify against `forge lint` as it's built)

| Module | Key | Purpose |
|---|---|---|
| `trigger` | `on-comment` | `avi:jira:commented:issue` → extraction pipeline |
| `trigger` | `on-comment-deleted` | `avi:jira:deleted:comment` → purge |
| `trigger` | `on-issue-updated` | fixVersion / duedate / status / resolution / parent changes → impact |
| `trigger` | `on-version-changed` | `avi:jira:{updated,released,unreleased,moved,merged,deleted}:version` |
| `scheduledTrigger` | `daily-recheck` | date-passed promises break even when nothing changes |
| `consumer` + `queue` (async events) | `extract-queue`, `impact-queue` | keep triggers fast; fan-out impact work |
| `sql` | `ledger` | Forge SQL schema + migrations (pending spike 6) |
| `llm` | `extractor-llm` | Claude via Forge LLMs |
| `jira:issuePanel` | `promises-panel` | "Promises on this ticket" (Jira + JSM) |
| `jira:globalPage` | `nexura-home` | Inbox · Customer ledger · Graph view · Settings (tabs) |
| `jira:adminPage` | `nexura-settings` | admin settings |
| `rovo:agent` | `nexura-agent` | NL Q&A over the ledger |
| `action` ×N | `list-promises`, `get-promise`, `check-promise-impact`, `check-before-reply`, `draft-customer-update` | shared by agent + MCP |
| `rovo:skill` | `promise-keeper` | packaged skill bound to our actions |
| `rovo:mcp` | `nexura-mcp` | read-only tools: `list-open-promises`, `check-before-reply`, `check-plan-change-impact` |
| Teamwork Graph | (scopes + persisted queries) | consume. Connector/object ingestion → spike 1b |

## 4. Key design decisions (provisional, confirmed in spikes)

1. **Storage: Forge SQL** (spike 6 confirms). We need multi-column filtering (customer × state × owner × due window), sorting by urgency, and a lookup of "all promises whose target ∈ {set of keys}" for impact fan-out. In KVS that means hand-maintained secondary indexes. SQL gives us one query per screen plus transactional state + history writes.
2. **Extraction runs in an async consumer**, not inline in the trigger. The trigger normalises, pre-filters (most comments stop here at $0), and enqueues only candidates.
3. **Rules-only mode**: AI off → the pre-filter + a deterministic pattern extractor produce `needs_confirmation` "possible promises" only. **REPLAY mode**: a fixture-backed extractor, labelled in the UI and logs. Judges and CI can exercise everything without LLM spend.
4. **Drafting is template-first**. The evidence is slotted into a deterministic template, and an optional LLM pass only rewrites the tone. A post-check rejects any draft that mentions a date or version absent from the evidence.
5. **Posting a reply is the only write to customer-visible surfaces.** It is always user-initiated (`asUser`), has an explicit confirm modal, and moves the state to `resolved`.

## 5. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Teamwork Graph persisted queries need TWG Labs contributor access, or the right object-type scopes don't exist for JSM orgs/versions | Weaker graph bonus | `GraphPort` + Jira REST fallback. Spike day 1, so access requests go in immediately. |
| Product-event latency makes the "seconds" demo slow | Hero moment | Realtime + "Re-check now". Rehearse on the demo site and record the take where it lands fast (no faking: the video shows real behaviour). |
| Forge LLM cost with no credits | Budget | Pre-filter (target >90% screened out), Haiku, result caching keyed by commentId+hash, REPLAY mode for dev/CI/eval reruns. |
| Monorepo workspace package inside the Forge bundler | Build | Spike early. Fallback: a `prebuild` copies `packages/core/dist` into `app/src/core`. |
| Apache Jira: some projects migrated to GitHub Issues, plus rate limits | Eval | Pick projects still on issues.apache.org (verify Kafka/Spark/Hadoop/Cassandra). Cache raw data, 1 req/s, honour robots/ToS. |
| Marketplace review needs vendor account, privacy policy, support contact | Bonus prize | Submit by **2026-12-12**. The user creates the vendor account (see §7). |
| `llm` module = major version + admin re-consent | Install friction | Add it in Phase 2 before any external sharing. |
| Single provisioned dev site, 90-day expiry | Env | Record the expiry. Seeder is idempotent, so the site can be rebuilt fast. |

## 6. Schedule (no Sundays)

| Dates | Milestone |
|---|---|
| Nov 25–28 | Phase 0 setup · Phase 1 spikes → `docs/SPIKES.md` → **report to user** |
| Nov 30–Dec 5 | core engine + tests, triggers, ledger, extractor, seed data |
| Dec 7–10 | UI: panel, inbox, ledger, graph view, settings, live updates |
| Dec 11–12 | Rovo agent/actions/skill, MCP + `skill.md`, TWG. **Marketplace submit Dec 12** |
| Dec 14–18 | eval harness + REPORT, polish, fresh-install bug bash |
| Dec 19–21 | README, diagram, video, Devpost. Final fresh-install test. Submit |

Cut order if behind: Confluence notes → goals → Realtime (poll) → bulk drafting.
Never cut: verifier, state machine, hero scenario, eval report, install-link test.

## 7. What I need from you (as each comes up)

1. `forge login` with an API token (you run it, never paste the token here).
2. `forge site provision` (interactive). Share the site URL/expiry, or let me read it from the command output.
3. Possibly: TWG Labs Query Builder access / contributor on the app, and any EAP form spike 1 turns up.
4. Marketplace vendor account (by ~Dec 8), support contact, privacy-policy host.
5. Env vars for the seeder (`ATLASSIAN_SITE`, `ATLASSIAN_EMAIL`, `ATLASSIAN_API_TOKEN`) set locally.
6. ~1–2 h of labelling help for the eval sample (mid-Dec).
