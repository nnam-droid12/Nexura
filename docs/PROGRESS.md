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

## Next
- User (≈5 min in the browser): TWG button on the runner page, Rovo Chat agent test, Rovo Studio MCP check + enable external MCP.
- Phase 2: monorepo skeleton (packages/core + app), CI, core engine with tests.

## Blockers
- None blocking Phase 2. Three browser-only spike checks pending (above).

## Decisions (and why)
- **Teamwork Graph is asUser-only** (measured). Triggers use the Jira REST GraphPort adapter, and UI/Rovo/MCP use TWG.
- **No web triggers in the production app**: they forfeit Runs on Atlassian eligibility.
- **Forge LLM Haiku 5.5** in an async consumer for extraction. Rovo for interactive surfaces (billed to the customer org, not us).
- **Doc differences from the brief** are recorded in `docs/PLAN.md §1`. Highlights: the action module is `action` (not `rovo:action`). Structured LLM output uses forced tool calls (no `response_format`). Teamwork Graph needs persisted Cypher queries. `app.rovo` metadata becomes mandatory 2027-01-05.
- **Hexagonal core** in `packages/core`, so the app and the eval harness run identical decision code.
- **Forge SQL** for the ledger (confirmed in spike 6: 34 ms insert, 25 ms indexed select).
