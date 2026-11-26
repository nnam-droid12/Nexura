# Phase 1 — feasibility spikes

All six spikes run from **one throwaway app**, [`spikes/probe`](../spikes/probe). It contains triggers, scheduled trigger, `sql`, `llm`, `action`, `rovo:agent`, `rovo:mcp` and a UI Kit runner page. One register/deploy/install answers every question.

Status legend: 📄 answered from docs · 🧪 measured on the dev site · ⏳ pending

## How to run
```
cd spikes/probe
forge register          # once; writes app.id into manifest.yml
forge deploy
forge install --demo-site   # pick Jira
forge logs --tail       # in a second terminal
```
Then open **Apps → Nexura Probe** in Jira and click each button.

---

## 1. Teamwork Graph API — ⏳ (docs 📄)
- 📄 **Preview**, available to all apps. No EAP form needed for read access.
- 📄 Backend: `api.asUser().requestTeamworkGraph(query, variables)`. It runs **as user only**, so it works from resolvers and UI but not as-app in triggers. **Big design impact:** trigger-time impact analysis can't use TWG as the app. Options are (a) Jira REST as the app in triggers, with TWG only where a user is present, or (b) checking whether `asApp()` is supported. → measure.
- 📄 Query language: GraphQL wrapping Cypher. **New apps can't run raw `cypherQuery`.** They must use curated queries or **persisted Cypher queries** registered in TWG Labs Query Builder (teamwork-graph.atlassian.com/query-builder) as an app contributor.
- 📄 Scopes per object type: `read:graph:issue:jira`, `read:graph:project:jira`, `read:graph:version:jira`, `read:graph:user:atlassian`, `read:graph:team:atlassian`, `read:graph:goal:atlassian`, `read:graph:project:atlassian`. **No JSM customer-organization scope exists.** Customer orgs come from the JSM REST API instead.
- 📄 A missing scope returns **empty results, not an error**.
- 📄 **Writing into the graph:** the `graph:connector` module with `@forge/teamwork-graph` (`graph.setObjects`) and scopes `write/read/delete:object:jira`. It must be installed in Jira. Object types are things like `atlassian:document`. → investigate whether a promise can be modelled as one (e.g. a document or work-item type) linked to the issue.
- 🧪 To measure: echo latency, the raw-cypher error text, whether a persisted query can be created for our app, and the Jira REST fallback traversal.

## 2. Triggers — ⏳ (docs 📄)
- 📄 `avi:jira:commented:issue` fires on comment **create and edit**. `avi:jira:deleted:comment` also exists.
- 📄 `avi:jira:updated:issue` changelog has `fromString`/`toString` for `fixVersions`, `duedate`, `status`, `resolution`, `IssueParentAssociation`.
- 📄 Version events: `avi:jira:{created,updated,released,unreleased,moved,merged,deleted}:version`.
- 📄 Events may take **up to 3 minutes** to arrive.
- 📄 Scheduled triggers: `fiveMinute | hour | day | week`. A `fiveMinute` re-check is possible, which also gives a polling fallback for the demo.
- 🧪 To measure: real delivery latency (`receivedAt` − `timestamp`), whether JSM public vs internal comments are distinguishable in the payload (`jsdPublic` / `visibility`), and Goals target-date events (none found in the Jira events reference).

## 3. AI extraction — ⏳ (docs 📄)
- 📄 `@forge/llm` is GA and billed per token, with no free quota. Structured output goes through a **forced tool call**, since there's no `response_format`. Models: `claude-haiku-5-5`, `claude-sonnet-5-5`, … (Haiku/Sonnet 5.x reject `temperature`).
- 📄 Rovo agents are user-invoked, and the docs show no way to invoke one programmatically from a trigger. → Forge LLM is the only trigger-time path.
- 🧪 To measure: latency and token usage for one comment (Haiku vs Sonnet), and cost per comment.

## 4. Rovo agent + action — ⏳
- 📄 `rovo:agent` (`prompt`, `conversationStarters`, `actions`, `skills`, `followUpPrompt`) and `action` (`actionVerb` GET/CREATE/UPDATE/DELETE/TRIGGER, `inputs` typed string/integer/number/boolean).
- 🧪 To measure: the agent appears in Rovo Chat and its action reads SQL rows.

## 5. `rovo:mcp` — ⏳
- 📄 Preview. `tools` = action keys. External endpoint: `https://mcp.atlassian.com/forge/<appId>`, OAuth 2.1. An admin enables it under *admin.atlassian.com → Apps → Sites → Connected apps → app → tools*. `app.rovo` metadata is required from 2027-01-05 (already in the probe).
- 🧪 To measure: the tool appears in Rovo Studio and is callable from Claude Code via `claude mcp add --transport http`.

## 6. Storage — ⏳ (docs 📄, provisional decision: **Forge SQL**)
- 📄 MySQL engine with secondary indexes. Limits: 128 MiB in dev, 1 GiB in prod, 150 DML/s, SELECT timeout 5 s, no foreign keys. Adding the module is a **major version bump**.
- Why SQL over KVS: our screens filter by customer × state × owner × due window and sort by urgency. Impact fan-out needs `WHERE target_key IN (…)`. KVS would need hand-maintained secondary indexes for each of these.
- 🧪 To measure: insert and select latency, and migration on install.
