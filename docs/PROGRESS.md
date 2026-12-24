# PilotDocket build progress

Updated: 2026-12-24

## Environment
- Node.js v24.11.1, npm 11.2.0, Windows Git Bash.
- Docker CLI present but Docker daemon is not running on this machine. Local MongoDB fallback uses a persistent single-node replica set through `mongodb-memory-server` (development only, `.data/mongo-dev`, loopback port 27027 because 27017 was occupied by an unrelated `mongod`). `docker-compose.yml` is supplied for a normal Docker setup and was not run here.
- Reference tests: `node --test reference/rules.test.mjs` -> 19 passed, 0 failed.
- Brand assets regenerated: `npm run brand:build` -> 5 PNGs from the SVG mark.

## Checkpoint
- **Screening path verified** — the real API integration suite (`apps/api/src/integration.test.ts`, 19 tests within `npm run test:integration` 24 passing) exercises the signed-in officer path from open and invited bids through corrected, signed claims and separate holds on an isolated MongoDB replica set. In addition, a live browser smoke over 73 pages across guest, officer, startup, expert, validator, finance and admin roles showed 0 failures and 0 page errors, and the Playwright E2E spec passed 5/5.

## Phase status
| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Reference review and domain rules package | Done: 31 domain tests pass |
| 1 | API core, persistent models, auth, verification, seeds | Done: API 24 tests pass (19 integration + 5 unit) |
| 2 | Challenges, search, eligibility impact, bids, expert review, selection | Done and exercised through integration tests + UI |
| 3 | Agreement, pilot, evidence comparison, validation, finance, expansion | Done and exercised through integration tests + UI |
| 4 | Web screens, brand assets, design system, accessibility | Done: strict typecheck, production build, all round-role screens wired to live endpoints |
| 5 | Integration tests, browser checks, docs and handover | Done: E2E 5/5, smoke 73/73, README and docs written; Docker and full signup browser walkthrough remain environment-scoped limits |

## Route / screen coverage
- Public: `/`, `/challenges`, `/challenges/:slug`, `/departments`, `/how-it-works`, `/about`, `/help`, `/privacy`, `/terms`, `/accessibility`, `/resources`, `/forbidden`, `/error`, `*`.
- Auth/onboarding: `/sign-in`, `/sign-up` + startup/department, `/verify-email`, `/forgot-password`, `/reset-password`, `/accept-invite`, `/verification-status`, `/onboarding/department`, `/onboarding/startup`.
- Account: `/account`, `/account/security`, `/notifications` (work with or without an active workspace).
- Admin: `/admin/verifications` (+ `/:id`), `/admin/organisations`, `/admin/people`, `/admin/invitations`, `/admin/audit`.
- Officer: `/gov`, `/gov/challenges` (+ `new`, `:id`, `:id/edit`), `/gov/startups` (+ `:profileId`), `/gov/lists`, `/gov/pilots`, `/gov/reviews`, `/gov/reports`, `/templates` (+ `/:id`).
- Startup: `/startup`, `/startup/profile`, `/startup/saved`, `/startup/invitations`, `/startup/applications` (+ `/:id`), `/startup/challenges/:roundId/apply`, `/startup/pilots`, `/startup/payments`.
- Expert: `/expert`, `/expert/assignments/:id`.
- Validator: `/validator`, `/validator/reviews/:id`.
- Finance: `/finance`, `/finance/reviews/:id`.
- Pilot workspace: `/pilots/:id` with tabs `agreement`, `milestones`, `evidence`, `obligations`, `validation`, `finance`, `expansion`, `timeline`.

## Verified commands
- `node --test reference/rules.test.mjs` — 19 pass
- `npm test` — domain 31 pass, API 24 pass
- `npm run typecheck` — pass
- `npm run lint` — pass
- `npm run build` — pass
- `npm run brand:build` — pass
- `npm run test:e2e` (API+web running, seeded) — 5 pass
- Local browser smoke — 73 page loads, 0 failures

## Failures
- None open. Fixed during verification: login did not auto-select an approved workspace (now lands in the role home); auth rate limiter was consuming `/auth/me` navigation and was narrowed to credential endpoints; duplicate Templates nav link removed; pilot section tabs changed from `tablist` links to a labelled nav so they behave as navigation links; E2E selectors updated.

## Next step
- Optional deployment hardening: run the Docker Compose route on a machine with Docker, add code-splitting for the web bundle, expand E2E into a full sign-up-to-expansion browser journey, and configure real SMTP/storage/scanning for any non-demo deployment. For local demo, seed a checkpoint and run `npm run dev`.
