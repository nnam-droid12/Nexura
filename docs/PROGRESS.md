# Progress log

## Environment
| Item | Value |
|---|---|
| Node | v24.22.3 ✅ (nvm-windows: `nvm use 24.22.3` in an admin shell) |
| Forge CLI | 16.0.0 ✅ |
| Dev site URL | https://one-atlas-vvvj.atlassian.net (`one-atlas-vvvj`) ✅ active |
| Dev site expiry | **2027-02-24** |
| Developer Space | `nexura-space` |
| Probe app | `nexura-probe` registered, id pending in manifest |
| Forge from Claude's shell | works in **PowerShell** (not Git Bash) after `forge login` in the VS Code terminal |

## Done
- 2026-11-25: repo initialised, `.gitignore`, `docs/PLAN.md` written after checking current Forge docs.
- 2026-11-25: Node 24.22.3 + Forge CLI 16.0.0 working. Gotcha: this machine uses **nvm-windows**, where the nodejs.org installer has no effect. Use `nvm install 24` then `nvm use <ver>` (admin shell).

## Next
- User runs `forge login` → `forge site provision` → verify site → `forge install --demo-site`.
- Phase 1 spikes (`spikes/`, results in `docs/SPIKES.md`).

## Blockers
- Waiting on user: probe app id from developer console (forge register did not write it into manifest).

## Decisions (and why)
- **Doc differences from the brief** are recorded in `docs/PLAN.md §1`. Highlights: the action module is `action` (not `rovo:action`). Structured LLM output uses forced tool calls (no `response_format`). Teamwork Graph needs persisted Cypher queries. `app.rovo` metadata becomes mandatory 2027-01-05.
- **Hexagonal core** in `packages/core`, so the app and the eval harness run identical decision code.
- **Forge SQL** for the ledger (provisional, spike 6).
