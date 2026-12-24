# PilotDocket

**Hack-A-Throne 2027 · PS12 — “Startup-friendly public procurement mechanism”**

PilotDocket is an evidence-based civic procurement prototype that lets city departments stress-test tender rules before publishing, discover startups both publicly and privately under **one equal rubric**, score proposals anonymously, verify CSV field evidence against fixed municipal records, track two-sided delays, and keep **Performance**, **Payment**, and **Expansion** as three **separate** auditable decisions.

> **Independent prototype · Fictional sample data · No real payments, signatures, or government registry lookups.**
> All departments, startups, people, scores, files, and settlements are fictional. PilotDocket is not a government system and does not claim legal compliance or real bank transfers.

---

## Documentation for Teammates & Judges

- **[Teammate Walkthrough & Module Guide (PDF)](docs/PilotDocket_Teammate_Guide.pdf)** — Plain-English guide to every module, worked examples (`VAD-01`, `VAD-02`, `VAD-03`, `SUR-01`, `AHM-01`), architecture diagram, roles, and step-by-step live walkthrough.
- **[Hosting Guide — Vercel Only + MongoDB Atlas](docs/DEPLOYMENT.md)** — Single-project Vercel deployment (`apps/web` + `/api/index.js` serverless Express API) connected to MongoDB Atlas.
- **[Demo Plan & Checkpoints](docs/DEMO.md)** — Demo checkpoints and recording plan.
- **[Test Results](docs/TEST_RESULTS.md)** · **[PS12 Coverage](docs/PS12_COVERAGE.md)**

---

## Key Differentiators (Non-CRUD Engines)

All decision math lives deterministically in `packages/domain/src/index.ts` (zero invented AI percentages):

1. **Tender Loophole Stress Test (`stressTestContract`)** — Detects before publication if a vendor can hit a 90% overall target while leaving an entire ward at 0% service, and flags impossible targets when government-blocked access exceeds the allowed miss budget.
2. **Eligibility Impact Simulator (`impact`)** — Shows how discretionary gates (₹50 lakh turnover, 3 years' experience) shrink the startup pool (`2/8 → 3/8 → 3/8 → 6/8`) while mandatory identity verification and field readiness stay locked.
3. **Dual Discovery + Equal-Rubric Fairness (`discover`, `scoreBid`, `averageReviews`)** — Departments publish open calls and save/invite startups from a private Research List. Invitations add **zero bonus marks**: in `VAD-01`, public applicant **LoopRoute (`83.0`)** beats invited **WardPath (`80.5`)** under masked `50% / 30% / 20%` scoring.
4. **CSV Evidence Verification & Version Diff (`evaluatePickupClaim`, `claimDiff`)** — Strips duplicate IDs against a locked city schedule and independent municipal log (`94` claimed → `6` repeats → `88 → 89 → 90`), preserves SHA-256 hashes and version diffs, and separates missing city logs from startup failure.
5. **Two-Sided Accountability & Delay Overlap (`blockedDaySummary`)** — Merges overlapping government-caused delays (`[0, 8)` + `[5, 12)` = **12 blocked days**, **3 overlap**, **18 usable days** out of 30) instead of double-counting.
6. **Decoupled Payment vs. Expansion (`deriveTrialDecisions`, `deriveOutstanding`)** — Even after a startup hits `90/100` and receives validator sign-off, **Finance** reviews milestone payouts independently (after certificate acceptance), while **Expansion** stays **On hold** on the **government department** until Ward C, D, and E clearances arrive.

---

## Multi-City Seeded Dataset

`npm run seed:demo` populates **5 challenges across 3 cities and 4 sectors** in MongoDB (`37` collections):

| Round | City / Sector | Status | Budget & Phased Milestones |
| --- | --- | --- | --- |
| `VAD-01` | Vadodara · Waste collection | `DECIDED` (active pilot) | ₹50,000 · 1 phase (`88 → 89 → 90`, signed off, cert missing, 2/5 wards clear) |
| `VAD-02` | Vadodara · Water-leak response | `OPEN` | ₹1,20,000 · 2 phases (₹40k setup + ₹80k SLA) |
| `VAD-03` | Vadodara · Street-light dispatch | `DRAFT` | ₹75,000 · 1 phase (ready for live Stress Test & Impact Sim) |
| `SUR-01` | Surat · BRTS crowding alerts | `OPEN` | ₹2,50,000 · 2 phases (₹1.0L setup + ₹1.5L latency) |
| `AHM-01` | Ahmedabad · Cold-chain clinics | `OPEN` | ₹1,80,000 · 3 phases (₹60k × 3) |

---

## Quick Start (Local)

**Requirements:** Node.js >= 22, npm 11.x, and MongoDB (local service on `27017`, Docker Compose replica set, or Atlas URI).

```bash
# 1. Install all workspace dependencies
npm install

# 2. Configure environment
cp .env.example .env
# Set a long random JWT_SECRET (32+ chars) and MONGODB_URI.
# - Local MongoDB standalone: MONGODB_URI=mongodb://127.0.0.1:27017/pilotdocket (transactions auto-disabled for dev only)
# - Docker Compose replica set (ACID transactions): npm run db:up
# - MongoDB Atlas: mongodb+srv://<user>:<password>@<cluster>.mongodb.net/pilotdocket?retryWrites=true&w=majority

# 3. Seed multi-city demo data (writes random per-account passwords to gitignored docs/demo-credentials.txt)
npm run seed:demo

# 4. Run API (http://127.0.0.1:4000) and Web (http://127.0.0.1:5173)
npm run dev
```

Open **http://127.0.0.1:5173**.

### Demo Accounts (passwords generated locally in `docs/demo-credentials.txt`)

- **Platform Admin:** `admin@pilotdocket.example`
- **Vadodara Officer:** `officer@vadodara.example` *(plus pending `pending.officer@vadodara.example`)*
- **Surat Officer:** `officer@surat.example`
- **Experts (masked scoring):** `expert@reviewers.example`, `expert2@reviewers.example`
- **Independent Validator:** `validator@validators.example`
- **Finance Reviewer:** `finance@reviewers.example`
- **Startups (S1–S8):** `looproute@startups.example`, `wardpath@startups.example`, `civicloop@startups.example`, `cleanarc@startups.example`, `streetleaf@startups.example`, `routeworks@startups.example`, `urbantrace@startups.example`, `wardfleet@startups.example`

*(Outgoing verification, password-reset, and invitation emails write to `.data/mail/*.json` locally — no real email is sent. To bootstrap a non-demo admin, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` and run `npm run admin:bootstrap`.)*

---

## Repository Structure

```text
PilotDocket/
├── api/
│   └── index.js          # Vercel Serverless Function entrypoint wrapping apps/api/dist/serverless.js
├── apps/
│   ├── web/              # React 18 + TypeScript + Vite + Tailwind + Recharts SPA
│   │   └── public/
│   │       └── demo-files/   # 8 downloadable synthetic CSV/JSON test datasets (/resources)
│   └── api/              # Express REST API, Mongoose models, auth/RBAC, services, PDF/CSV exports
├── packages/
│   ├── domain/           # Pure deterministic rules engine (34 unit tests)
│   └── contracts/        # Shared Zod schemas and constants
├── reference/            # Isolated worked-example reference logic (19 tests)
├── scripts/              # Brand SVG → PNG asset generator
├── docs/                 # Teammate PDF guide, DEPLOYMENT.md, DEMO.md, TEST_RESULTS.md, PS12_COVERAGE.md
├── docker-compose.yml    # Local MongoDB single-node replica set (rs0)
├── vercel.json           # Single-project Vercel config (apps/web + /api/index serverless API)
└── .env.example          # Environment variable template (no secrets)
```

---

## Scripts & Verification

```bash
npm run dev                  # Start API (:4000) and web (:5173)
npm run build                # Build API (tsup) and web (tsc + Vite)
npm run typecheck            # Strict TypeScript across all 4 workspaces
npm run lint                 # ESLint flat config
npm run test:domain          # 34 pure domain-logic tests
npm run test:integration     # 24 API tests (19 integration on MongoMemoryReplSet + 5 unit)
node --test reference/rules.test.mjs   # 19 isolated reference tests
npm run seed:demo            # Seed multi-city demo workspace (default: signed_certificate_missing)
npm run demo:checkpoint -- <draft|ready_for_scoring|active_trial|signed_certificate_missing>
```

---

## Architecture & Security

- **Authentication:** Email + password hashed with **Argon2id**, short-lived JWT access + rotating refresh tokens in **HttpOnly** cookies, CSRF token (`x-csrf-token` + `Origin` check), single-use time-limited verification/reset/invitation tokens, server-side session revocation.
- **Role-Based Access Control (6 roles):** `PLATFORM_ADMIN`, `OFFICER`, `STARTUP_MEMBER`, `EXPERT`, `VALIDATOR`, `FINANCE`. Verified emails alone never grant authority; org memberships require independent admin approval or scoped invitations.
- **37 Mongoose Collections** storing persistent records, versioned agreements/claims/assessments, append-only audit events, SHA-256 digests, notifications, and idempotency keys.
- **Runtime DB Detection:** Automatically enables full ACID multi-document transactions on MongoDB replica sets / Atlas (`hello.setName`), and safely supports standalone local `mongod` in development only.

---

## Explicit Limitations (Prototype Scope)

- **No real payments, legal signatures, or government certificates** — finance settlements are `SETTLED_SIMULATED` records; acknowledgements and uploaded certificates are prototype records.
- **No live DPIIT / Startup India or GeM APIs** — recognition numbers are unverified self-entered references (`GEM_CONNECTOR_URL` / `STARTUP_REGISTRY_CONNECTOR_URL` are disabled when empty).
- **Local mail & file storage** — `.data/mail` stores JSON emails locally unless SMTP is configured; `.data/files` holds private uploads outside the web root (malware scanning is not configured).
- **Not legal/procurement certification** — independent security, legal, and procurement review is required before real public use.
