# Hosting Guide — Vercel Only + MongoDB Atlas (No Render)

PilotDocket deploys **everything (frontend SPA + Express API)** directly on **Vercel** using a single GitHub repository (`moviesmoc/PilotDocket`) connected to **MongoDB Atlas**.

- **`apps/web`** builds to `apps/web/dist` and serves globally from Vercel's CDN.
- **`api/index.js`** wraps the compiled Express API (`apps/api/dist/serverless.js`) as a Vercel Serverless Function at `/api/*` — same domain, so HttpOnly session & CSRF cookies work natively with zero CORS setup.
- **MongoDB Atlas (`pilotdocket`)** stores all 37 collections **plus** uploaded files (`fileblobs` collection, auto-enabled on Vercel via `STORAGE_BACKEND=mongo`) so evidence CSVs and certificates persist across serverless cold starts.

---

## Step 1 — MongoDB Atlas Setup

1. Ensure **Security → Network Access** has **`0.0.0.0/0`** (`Active`) so Vercel's dynamic serverless IPs can connect.
2. Your `MONGODB_URI` must include the database name `/pilotdocket` right before `?retryWrites=true&w=majority`:
   ```text
   mongodb+srv://<DB_USER>:<DB_PASSWORD>@<CLUSTER>.mongodb.net/pilotdocket?retryWrites=true&w=majority
   ```
3. Atlas is a replica set, so full multi-document ACID transactions run automatically (`transactionsSupported: true`).

> **Never commit `MONGODB_URI`, passwords, or `.env` to GitHub.**

---

## Step 2 — Deploy on Vercel (1 project, no Render!)

1. Sign in at [https://vercel.com](https://vercel.com) with GitHub.
2. Click **Add New → Project** → import **`moviesmoc/PilotDocket`**.
3. Leave **Root Directory** blank and **Framework Preset** as **Vite** (`vercel.json` configures the build automatically):
   - Install Command: `npm install`
   - Build Command: `npm run build` *(builds both `@pilotdocket/api` serverless bundle and `@pilotdocket/web`)*
   - Output Directory: `apps/web/dist`
4. Open **Environment Variables** and add these keys (select **Production** & **Preview**):

   | Key | Value |
   | --- | --- |
   | `MONGODB_URI` | Your Atlas `mongodb+srv://...` connection string (with `/pilotdocket?retryWrites=true&w=majority`) |
   | `MONGODB_DB_NAME` | `pilotdocket` |
   | `JWT_SECRET` | Any strong random string (**32+ characters** — e.g. generated with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
   | `NODE_ENV` | `staging` *(keeps demo clock & sample-data banner active; use `production` for non-demo production)* |
   | `COOKIE_SECURE` | `1` |
   | `TRUST_PROXY` | `1` |
   | `STORAGE_BACKEND` | `mongo` |
   | `LOCAL_MONGO_FALLBACK` | `0` |
   | `DEMO_MODE` | `1` |
   | `DEMO_CLOCK_ENABLED` | `1` |

5. Click **Deploy**!
6. Once deployed, verify:
   - `https://YOUR-APP.vercel.app/api/v1/health/ready` → `{"status":"ready","database":"connected",...}`
   - `https://YOUR-APP.vercel.app` → opens the landing page with live challenges loaded from MongoDB Atlas!
   - Sign in using any account from your local `docs/demo-credentials.txt`.

*(Optional: if you use a custom domain, also set `WEB_ORIGIN` and `APP_ORIGIN` to `https://your-domain.com` — default `*.vercel.app` production and preview domains are handled automatically via `VERCEL_URL` and `VERCEL_PROJECT_PRODUCTION_URL`.)*

---

## Important Vercel Serverless Caveats

- **Uploaded files persist in MongoDB (`fileblobs`):** All seeded `VAD-01` CSVs and any live uploads up to 4.5 MB (Vercel's request body cap) persist in Atlas across cold starts.
- **Email verification / password reset / invites:** Without `SMTP_HOST`, Vercel has no persistent local `.data/mail` inbox (writes go to ephemeral `/tmp`). For teammates signing up with brand-new emails on the live link, either add free SMTP credentials (`SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`) in Vercel env vars, or share the pre-verified seeded accounts privately from your local `docs/demo-credentials.txt`.
- **Background outbox worker:** Doesn't run continuously on serverless; in-app notifications are saved directly to MongoDB during each request so they work normally.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `503 SERVICE_UNAVAILABLE` on `/api/v1/health/ready` | Verify `MONGODB_URI` has `/pilotdocket?retryWrites=true&w=majority`, double-check the DB password, and confirm `0.0.0.0/0` is **Active** in Atlas **Network Access**. |
| `403 CSRF_ORIGIN` | Set `WEB_ORIGIN` and `APP_ORIGIN` in Vercel env vars to your exact `https://YOUR-APP.vercel.app` URL (no trailing `/`) and redeploy. |
| `401` after login | Confirm `COOKIE_SECURE=1` and you are opening `https://` (not `http://`). |
| Windows local CLI TLS error when connecting to Atlas | Run Node 22/24 with `node --use-system-ca` (not needed on Vercel Linux). |
