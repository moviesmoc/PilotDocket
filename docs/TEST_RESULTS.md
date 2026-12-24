# PilotDocket test results

Last run: 24 December 2026 (local Windows machine, Git Bash, Node v24.11.1, npm 11.2.0).

## Summary

| Check | Command | Result |
| --- | --- | --- |
| Reference example tests (isolated from app) | `node --test reference/rules.test.mjs` | **19 passed, 0 failed** |
| Domain rules | `npm run test:domain` | **34 passed** (1 file — includes 3 Tender Loophole Stress Test checks) |
| API unit + integration | `npm run test:integration` | **24 passed** (2 files: 19 integration + 5 unit) |
| Root test script | `npm test` | **Passed** (34 domain + 24 API) |
| TypeScript (contracts, API, web) | `npm run typecheck` | **Passed, 0 errors** |
| ESLint | `npm run lint` | **Passed, 0 errors/warnings** |
| Production build | `npm run build` | **Passed** (API tsup + web tsc/Vite; web bundle emits a >500 kB chunk-size warning only) |
| Brand asset build | `npm run brand:build` | **Passed** — 32/180/192/512/print-512 PNGs generated from SVG |
| Browser smoke (custom Playwright script, not committed) | 73 page loads across guest and six demo roles | **73 OK, 0 failed, 0 page/console errors** (two 401 guest `/auth/me` checks ignored as expected) |
| Playwright E2E walkthrough | `npm run test:e2e` against seeded demo servers | **5 passed (23.3 s)** |

A visual check of the officer Evidence page was taken from the running app (local temp screenshot) and showed the pilot header, three separate answers (Performance: Signed; Payment: Certificate Due; Expansion: Waiting for Clearances), target marker at 90% (90 of 100), 90 matched, and the validation sign-off alongside.

## What the API integration suite covers

`apps/api/src/integration.test.ts` runs against an isolated `MongoMemoryReplSet` (no local data touched) and exercises real routes, services, transactions, CSRF and idempotency. It covers, among other things:

- Registration/sign-in state, workspace selection, role guards and second-department isolation (404 for another department's pilot).
- Public challenge listing and detail, saved calls, invitations through the same form and rubric.
- Eligibility and bid drafts; submit receipts; withdraw; server-side eligibility refusal.
- Expert assignment, mandatory conflict declaration, recusal, anonymous payload (no identity or original attachments), withholding on suspected identity leak, draft edits, finalise and lock, ranking changes.
- Selection board, tie/unlock rules, selection recording, pilot/agreement creation, acknowledgements, reviews, activation.
- Claim CSV upload (94/95/96 rows), repeat/late/missing-log/unknown flags, correction with reason, malformed upload rejected without a version, stale evidence conflict.
- Independent validator sign-off, return, dispute, stale-source checks, role separation.
- Certificate upload, officer accept/return, single finance review queued once sign-off + accepted certificate exist, approval for processing, hold/return, simulated settlement, role restrictions.
- Obligations ledger and distinct blocked-day maths, site clearances, expansion decision gates, correction-window extension, timeline and export, templates.

`apps/api/src/unit.test.ts` adds focused unit checks (5 tests) alongside the 31 domain tests.

## What the Playwright E2E spec covers

`apps/web/e2e/walkthrough.spec.ts` (5 tests) runs against the local seeder and `docs/demo-credentials.txt`:

1. Public home, challenge list → challenge detail, departments and local demo resources.
2. Officer sign-in → `/gov`, pilot workspace, all nine pilot tabs (agreement, milestones, evidence, obligations, validation, finance, expansion, timeline), challenge-new page.
3. Startup sign-in → `/startup`, profile, applications, pilot workspace tabs, and forbidden access to `/gov`.
4. Expert, validator and finance queues load for their accounts.
5. Platform admin lands in `/admin` and loads verifications and audit.

The E2E suite is deliberately read-oriented against seeded data. It is **not** a full browser walkthrough from sign-up to expansion; that continuous path is covered by the four checkpoints plus the API integration suite. The 2:50 manual recording plan is in `docs/DEMO.md`.

## Recent updates verified (24 December 2026)

- **Local MongoDB `127.0.0.1:27017/pilotdocket`:** Added runtime replica-set detection (`supportsTransactions()`) so standalone local `mongod` works for dev while Atlas/Docker replica sets keep full ACID transactions.
- **Multi-city showcase seed (`showcase: true`):** Added `VAD-02` (2-phase water), `VAD-03` (draft street-light dispatch), `SUR-01` (2-phase Surat BRTS), and `AHM-01` (3-phase Ahmedabad cold-chain) alongside canonical `VAD-01`. Tests keep `showcase: false`.
- **Tender Loophole Stress Test:** Added `stressTestContract()` (+3 unit tests) and `POST /api/v1/gov/challenges/:id/stress-test`.
- **Auth & UI fixes verified in live browser:**
  - Single-use email verification deduplicated across React StrictMode double-effects (1 `POST` → `200`; reload → `410`).
  - `POST /api/v1/auth/resend` preserves `startup` vs `department` onboarding path.
  - `logout('/')` preserves the live TanStack Query `['me']` observer and redirects atomically to `/` showing `Sign in` and `Create account` (no stale `Open workspace` state or `401` reference errors).
  - `/gov/startups/:profileId` route param and `openRoundsList` `<option>` key warning fixed (0 console warnings).

## Environment limitations and what was not verified

- **Docker was not available** on this machine (daemon not running). `docker-compose.yml` and `npm run db:up` were not exercised. The local run used the persistent `mongodb-memory-server` replica-set fallback (`LOCAL_MONGO_FALLBACK=1`) on port 27027 because port 27017 was occupied by an unrelated `mongod` process.
- **No production deployment** was performed or tested. Built assets were produced, and the Vite dev server + API dev process were exercised.
- **No real SMTP/email** was sent. Messages go to local JSON files in `.data/mail`; optional SMTP configuration is untested.
- **No external connectors** (GEM connector, startup registry, real payments, registry lookups, virus scanner) were configured or verified. Files are marked `DEMO_UNSCANNED_SYNTHETIC` in demo mode.
- **No real mobile/assistive-technology audit** was performed. Responsive layouts and labels were built to WCAG-minded patterns (skip link, focus rings, labelled controls, status text not by colour alone), but manual screen-reader testing is outstanding.
- **Passwords and live demo data** are local only and gitignored; do not reuse them anywhere.
- API test runs use a separate in-memory database, so running them does not change the local demo workspace.

## Known non-failing warnings

- Web build warns that one JS chunk is >500 kB after minification (no code-splitting configured).
- Dev-only React StrictMode double-effects are expected; server mutations rely on idempotency keys and guards.
