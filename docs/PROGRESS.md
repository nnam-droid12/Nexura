# Progress log

## Environment
| Item | Value |
|---|---|
| Node | v24.22.3 ✅ (nvm-windows: `nvm use 24.22.3` in an admin shell) |
| Forge CLI | 16.0.0 ✅ |
| Dev site URL | https://one-atlas-vvvj.atlassian.net (`one-atlas-vvvj`) ✅ active |
| Dev site expiry | **2027-02-24** |
| Developer Space | `nexura-space` |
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

## Next
- User: Rovo Studio check that the MCP tool appears, then enable external MCP (admin.atlassian.com).
- Phase 2 remaining: the Forge app (`app/`): manifest, triggers → queues → consumers, Forge SQL ledger + migrations, JiraRest GraphPort, Forge LLM adapter, settings; then the seed script.

## Blockers
- None. One browser-only check pending (MCP in Rovo Studio).

## Decisions (and why)
- **Teamwork Graph is asUser-only** (measured). Triggers use the Jira REST GraphPort adapter, and UI/Rovo/MCP use TWG.
- **No web triggers in the production app**: they forfeit Runs on Atlassian eligibility.
- **Forge LLM Haiku 5.5** in an async consumer for extraction. Rovo for interactive surfaces (billed to the customer org, not us).
- **Doc differences from the brief** are recorded in `docs/PLAN.md §1`. Highlights: the action module is `action` (not `rovo:action`). Structured LLM output uses forced tool calls (no `response_format`). Teamwork Graph needs persisted Cypher queries. `app.rovo` metadata becomes mandatory 2027-01-05.
- **Hexagonal core** in `packages/core`, so the app and the eval harness run identical decision code.
- **Date ambiguity policy:** resolve to the latest reasonable deadline ("by March" → 31 Mar, "next Friday" → Friday of next calendar week), so Nexura never calls a promise broken early. Anything unpinnable → needs_confirmation.
- **The model proposes only quote / raw span / conditional / confidence.** Kind, deadline, target and state are code.
- **Forge SQL** for the ledger (confirmed in spike 6: 34 ms insert, 25 ms indexed select).
