# Progress log

## Environment
| Item | Value |
|---|---|
| Node | v22.21.1 ✅ (≥20) |
| Forge CLI | _installing_ (need ≥ 13.3.0 for `rovo:mcp`) |
| Dev site URL | _pending `forge site provision`_ |
| Dev site expiry | _pending_ |
| Forge app id | _pending `forge register`_ |

## Done
- 2026-11-25: repo initialised, `.gitignore`, `docs/PLAN.md` written after checking current Forge docs.

## Next
- Install Forge CLI → user runs `forge login` → `forge site provision` → verify site.
- Phase 1 spikes (`spikes/`, results in `docs/SPIKES.md`).

## Blockers
- Waiting on user: `forge login`, `forge site provision`.

## Decisions (and why)
- **Doc differences from the brief** are recorded in `docs/PLAN.md §1`. Highlights: the action module is `action` (not `rovo:action`). Structured LLM output uses forced tool calls (no `response_format`). Teamwork Graph needs persisted Cypher queries. `app.rovo` metadata becomes mandatory 2027-01-05.
- **Hexagonal core** in `packages/core`, so the app and the eval harness run identical decision code.
- **Forge SQL** for the ledger (provisional, spike 6).
