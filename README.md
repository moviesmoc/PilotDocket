# PilotDocket

**Hack-A-Throne 2027 · PS12 — Startup-friendly public procurement mechanism**

**Live Prototype:** [https://pilotdocket.vercel.app](https://pilotdocket.vercel.app) · **License:** [MIT](LICENSE)

PilotDocket is an evidence-based civic procurement platform that helps government departments draft outcome-based pilot challenges, prevent unfair tender exclusions before publishing, discover startups both publicly and via semantic search under **one equal blind rubric**, verify CSV field evidence with anomaly signals, track overlapping two-sided delays, and keep **Performance**, **Payment**, and **Expansion** as three **separate** auditable decisions.

> **Independent prototype · Fictional sample data · No real payments, signatures, or government registry lookups.**
> All departments, startups, people, scores, files, and settlements are fictional. PilotDocket is not a government system and does not execute real bank transfers.

---

## Documentation for Judges & Teammates

- **[Teammate Walkthrough & Module Guide (PDF)](docs/PilotDocket_Teammate_Guide.pdf)** — Plain-English guide to every module, worked examples (`VAD-01`, `VAD-02`, `VAD-03`, `SUR-01`, `AHM-01`), architecture diagram, roles, and step-by-step live walkthrough.
- **[Hosting Guide — Vercel Only + MongoDB Atlas](docs/DEPLOYMENT.md)** — Single-project Vercel deployment (`apps/web` + `/api/index.js` serverless Express API) connected to MongoDB Atlas.
- **[Demo Plan & Checkpoints](docs/DEMO.md)** · **[Test Results](docs/TEST_RESULTS.md)** · **[PS12 Coverage](docs/PS12_COVERAGE.md)**

---

## Why PilotDocket (Not Another Tender CRUD Portal)

An official **Comptroller & Auditor General of India (CAG)** compliance audit of Karnataka's Grand Challenge Initiative found that **6** shortlisted solutions received **₹3.13 crore** in grants (₹4.13 crore total spend), yet **0** were scaled by host departments — in one water-monitoring pilot targeting 50 installations, late departmental clearances covered only 4 centres.

PilotDocket puts **AI only where it helps people think** (drafting, scanning, matching, anomaly flagging) and keeps **all consequential scoring, eligibility, verification, and payment math 100% deterministic and human-decided**.

### 1. Deterministic Engines (`packages/domain/src/index.ts`)

1. **Tender Loophole Stress Test (`stressTestContract`)** — Tests before publication whether a vendor can hit an aggregate target (e.g. 90%) while skipping an entire small ward at 0% service, and closes the gap with a frozen per-zone coverage floor (e.g. 70%).
2. **Eligibility Impact Simulator (`impact`)** — Previews how discretionary gates (minimum turnover, operating years) shrink the startup pool (`2/8 → 3/8 → 3/8 → 6/8` in the reference cohort) while mandatory identity review and field readiness stay locked.
3. **Dual Discovery & Equal-Rubric Fairness (`discover`, `scoreBid`, `averageReviews`)** — Departments publish open calls and maintain private Research Lists/invitations. Invitations add **zero bonus marks**: in `VAD-01`, public applicant **LoopRoute (`83.0`)** beats invited **WardPath (`80.5`)** under blind `50% / 30% / 20%` scoring with conflict declarations.
4. **CSV Evidence Reconciliation & Version Diff (`evaluatePickupClaim`, `claimDiff`)** — Cross-checks startup CSV uploads against the fixed municipal schedule and independent municipal log (`94` claimed → `6` duplicate rows stripped → `88 → 89 → 90`), preserving immutable SHA-256 hashes and version diffs.
5. **Two-Sided Accountability & Delay Overlap (`blockedDaySummary`)** — Merges overlapping government delays (`[0, 8)` + `[5, 12)` = **12 unique blocked days**, **3 overlap**, **18 active days** out of 30) instead of double-counting.
6. **Decoupled Payment vs. Expansion (`deriveTrialDecisions`, `deriveOutstanding`)** — Even after verified `90/100` performance and independent validator sign-off, **Finance** queues milestone review independently (once the certificate is filed), while **Expansion** stays **On hold** until the department clears remaining ward permissions (2/5 cleared in `VAD-01`).

### 2. AI / ML Features (Live via Gemini API + Local Fallbacks)

| Feature | Model / Method | Safety Boundary |
| :--- | :--- | :--- |
| **Challenge Drafter & Restrictive-Clause Scanner** | `gemini-2.5-flash` (strict Zod JSON output) | Drafts outcome briefs, flags missing baselines & restrictive clauses (e.g. high turnover gates), and automatically runs deterministic eligibility + loophole audits. Transparent local-rule fallback if unconfigured. |
| **Semantic Startup Matching** | `gemini-embedding-001` (768-dim vectors + cosine similarity) | Cached on `StartupProfile` (invalidated on edits) for natural-language search across opted-in startups. **Zero bonus marks** in eligibility or evaluation. Lexical fallback if unconfigured. |
| **Unsupervised Evidence Anomaly Detector** | MAD Modified Z-score bursts, CV uniformity, SLA-cutoff clustering, duplicate concentration, missing-log streak | Scores `0–100` risk level purely as **advisory signals** for human inspectors — never auto-rejects submissions. |

---

## Multi-City Seeded Dataset

`npm run seed:demo` populates **5 challenges across 3 cities and 4 sectors** in MongoDB (`37` collections):

| Round | City / Sector | Status | Budget & Phased Milestones |
| --- | --- | --- | --- |
| `VAD-01` | Vadodara · Waste collection | `DECIDED` (active pilot) | ₹50,000 · 1 phase (`88 → 89 → 90`, validated, cert pending, 2/5 wards clear) |
| `VAD-02` | Vadodara · Water-leak response | `OPEN` | ₹1,20,000 · 2 phases (₹40k setup + ₹80k SLA) |
| `VAD-03` | Vadodara · Street-light dispatch | `DRAFT` | ₹75,000 · 1 phase (ready for live Stress Test & Impact Simulator) |
| `SUR-01` | Surat · BRTS crowding alerts | `OPEN` | ₹2,50,000 · 2 phases (₹1.0L setup + ₹1.5L latency) |
| `AHM-01` | Ahmedabad · Cold-chain clinics | `OPEN` | ₹1,80,000 · 3 phases (₹60k × 3) |

---

## Tech Stack & Architecture

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Recharts, TanStack Query (`apps/web`)
- **Backend:** Node.js, Express, Mongoose, Zod, PDFKit, `csv-parse`, Nodemailer (`apps/api`, compiled via `tsup` for Vercel Node runtime at `api/index.js`)
- **Database & Storage:** MongoDB Atlas (replica set with ACID transactions; `fileblobs` collection via `STORAGE_BACKEND=mongo` on Vercel) + local standalone/Docker fallback
- **AI / ML:** Google Gemini API (`gemini-2.5-flash` + `gemini-embedding-001`) + deterministic statistical anomaly detection
- **Auth & Security:** **Argon2id** password hashing, short-lived JWT access + rotating refresh tokens in **HttpOnly** cookies, CSRF token (`x-csrf-token` + `Origin` check), **6-digit numeric email OTP** (HMAC-SHA256 hashed, 10-min expiry, 5-attempt cap, 60 s resend cooldown) alongside single-use 24-hour verification links, **6-role RBAC** (`PLATFORM_ADMIN`, `OFFICER`, `STARTUP_MEMBER`, `EXPERT`, `VALIDATOR`, `FINANCE`), and independent admin approvals.

---

## Quick Start (Local)

**Requirements:** Node.js >= 22, npm 11.x, and MongoDB (local service on `27017`, Docker Compose replica set, or Atlas URI).

```bash
# 1. Install all workspace dependencies
npm install

# 2. Configure environment (copy template, never commit .env)
cp .env.example .env
# Required:
#   JWT_SECRET=<random 32+ char string>
#   MONGODB_URI=mongodb://127.0.0.1:27017/pilotdocket
#   (or MongoDB Atlas: mongodb+srv://<db_user>:<db_password>@<cluster>.mongodb.net/pilotdocket?retryWrites=true&w=majority)
# Optional:
#   SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS  (Gmail App Password; blank writes to .data/mail/*.json)
#   GEMINI_API_KEY                                 (blank uses transparent local rule/keyword fallbacks)

# 3. Seed multi-city demo data (writes random local passwords to gitignored docs/demo-credentials.txt)
npm run seed:demo

# 4. Run API (http://127.0.0.1:4000) and Web (http://127.0.0.1:5173)
npm run dev
```

Open **http://127.0.0.1:5173**. For production deployment on **Vercel + MongoDB Atlas**, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

### Seeded Demo Accounts (passwords written locally to `docs/demo-credentials.txt`)

- **Platform Admin:** `admin@pilotdocket.example`
- **Department Officers:** `officer@vadodara.example`, `officer@surat.example` *(plus pending `pending.officer@vadodara.example`)*
- **Experts (blind scoring):** `expert@reviewers.example`, `expert2@reviewers.example`
- **Independent Validator:** `validator@validators.example`
- **Finance Reviewer:** `finance@reviewers.example`
- **Startups (S1–S8):** `looproute@startups.example`, `wardpath@startups.example`, `civicloop@startups.example`, `cleanarc@startups.example`, `streetleaf@startups.example`, `routeworks@startups.example`, `urbantrace@startups.example`, `wardfleet@startups.example`

---

## Repository Structure

```text
PilotDocket/
├── api/
│   └── index.js          # Vercel Serverless Function entrypoint wrapping apps/api/dist/serverless.js
├── apps/
│   ├── web/              # React 18 + TypeScript + Vite + Tailwind + Recharts SPA
│   │   └── public/
│   │       ├── brand/    # Official PilotDocket SVG logos & PNG icons
│   │       └── demo-files/   # 8 downloadable synthetic CSV/JSON test datasets (/resources)
│   └── api/              # Express REST API, Mongoose models, auth/OTP/RBAC, Gemini client, exports
├── packages/
│   ├── domain/           # Pure deterministic rules & anomaly detection engine (37 tests)
│   └── contracts/        # Shared Zod schemas and constants
├── reference/            # Isolated worked-example reference logic (19 tests)
├── scripts/              # Brand SVG → PNG asset generator
├── docs/                 # Teammate PDF guide, DEPLOYMENT.md, DEMO.md, TEST_RESULTS.md, PS12_COVERAGE.md
├── docker-compose.yml    # Local MongoDB single-node replica set (rs0)
├── vercel.json           # Single-project Vercel config (apps/web + /api/index serverless API)
├── .env.example          # Environment variable template (no secrets)
└── LICENSE               # MIT License
```

---

## Scripts & Verification

```bash
npm run dev                  # Start API (:4000) and web (:5173)
npm run build                # Build API (tsup) and web (tsc + Vite)
npm run typecheck            # Strict TypeScript across all 4 workspaces
npm run lint                 # ESLint flat config
npm run test:domain          # 37 domain-logic & anomaly-detector unit tests
npm run test:integration     # 25 API tests (20 integration on MongoMemoryReplSet + 5 unit)
node --test reference/rules.test.mjs   # 19 isolated reference tests
npm run seed:demo            # Seed multi-city demo workspace
npm run demo:checkpoint -- <draft|ready_for_scoring|active_trial|signed_certificate_missing>
```

---

## Explicit Limitations (Prototype Scope)

- **No real payments, legal signatures, or government certificates** — finance settlements are `SETTLED_SIMULATED` records; acknowledgements and uploaded certificates are prototype records.
- **No live DPIIT / Startup India or GeM APIs** — recognition numbers are unverified self-entered references (`GEM_CONNECTOR_URL` / `STARTUP_REGISTRY_CONNECTOR_URL` are disabled when empty).
- **Local mail & uploads when unconfigured** — `.data/mail` stores JSON emails unless SMTP is configured; `.data/files` holds private local uploads (Vercel uses MongoDB `fileblobs`); malware scanning is not configured.
- **Not legal/procurement certification** — independent security, legal, and procurement review is required before real public use.
