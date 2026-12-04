# FounderBridge Ideathon

Official registration and information portal for **FounderBridge Ideathon** — an online ideathon where individuals and teams (up to 4 participants) submit project ideas across six themes.

## Main Features

- **Event Landing Page (`/`)**: Event schedule, registration deadline (`10 December · 12:00 PM IST`), entry fee overview (`₹150` per registration), six Ideathon themes, and organizing team contact.
- **Registration Flow (`/register`)**:
  - Supports Individual and Team (2–4 participants) registrations with Team Leader designation and per-participant details.
  - Client-side and server-side (Zod) validation for Indian mobile numbers, emails, word limits (50 words for title, 250 words for description), and team consistency.
  - SHA-256 `submissionHash` deduplication to prevent duplicate records from accidental double-submissions or retries.
  - Manual UPI payment flow (`₹150` exact) with prefilled UPI QR code, static PhonePe QR fallback, and text-preserving UTR / transaction reference submission.
- **Customer Care (`/customer-care`) & FAQs (`/faq`)**: Support contacts and answers for event, registration, and payment questions.
- **Light & Dark Mode**: Hanging pendant bulb toggle in the top-right corner with smooth theme transition.
- **Rate Limiting & Error Handling**: IP-based rate limiting on registration/payment endpoints and safe JSON error handling.

## Technology Stack

- **Frontend**: React 19, TypeScript, Vite 7, Wouter, Tailwind CSS, Lucide Icons, `qrcode`
- **Backend**: Node.js (v24+), Express, tRPC, Zod
- **Database**: MySQL (via Drizzle ORM) in production; built-in `node:sqlite` (WAL mode) for local development
- **Testing**: Vitest

## Folder Structure

```text
client/
  index.html                 # HTML entry point
  public/                    # Static assets (logo, QR code, theme & avatar images)
  src/
    components/              # Shared UI components (SiteFooter, HangingBulb, UI primitives)
    contexts/                # ThemeContext (light/dark mode)
    lib/                     # Payment UPI helper, tRPC client, utilities
    pages/                   # Home & RegistrationPage, CustomerCarePage & FAQPage
    index.css                # Global styles and dark theme tokens
server/
  _core/                     # Express entry, Vite dev/static middleware, OAuth & tRPC setup
  db.ts                      # MySQL connection pool (Drizzle)
  localRegistrationDb.ts     # Local SQLite store for development
  registration.ts            # Validation schemas, registration & UTR submission logic
  routers.ts                 # tRPC routes
  *.test.ts                  # Vitest validation, capacity, auth, and QR tests
drizzle/
  schema.ts                  # MySQL schema (registrations, participants, ideas, payments, auditLogs)
shared/                      # Shared constants and types
```

## Local Installation

```bash
pnpm install
```

Copy `.env.example` to `.env` if you need custom ports or database settings:

```bash
cp .env.example .env
```

## Environment Variables

See [`.env.example`](.env.example):

- `NODE_ENV`: `development` or `production`
- `PORT`: Server port (default `3000`)
- `DATABASE_URL`: MySQL connection string (**required in production**; in `development` without `DATABASE_URL`, the app uses `.local/founderbridge.sqlite`)
- `FOUNDERBRIDGE_LOCAL_DB_PATH`: Optional custom path for local SQLite development storage
- `MANUS_PROJECT_ID`, `MANUS_JWT_SECRET`, `MANUS_OAUTH_API_URL`, `OWNER_OPEN_ID`: Optional OAuth/admin dashboard configuration

## Database Setup & Migrations

For production MySQL deployment, set `DATABASE_URL` and push/migrate the Drizzle schema:

```bash
pnpm db:push
```

Or run migrations:

```bash
pnpm db:migrate
```

In local development (`NODE_ENV=development` without `DATABASE_URL`), `.local/founderbridge.sqlite` is initialized automatically on first request.

## Running the Development Server

Start the full Express + Vite development server:

- **macOS / Linux:**
  ```bash
  pnpm dev
  ```
- **Windows PowerShell:**
  ```powershell
  $env:NODE_ENV="development"; npx tsx server/_core/index.ts
  ```

Then open `http://localhost:3000`.

## Running Tests & Checks

```bash
pnpm check    # TypeScript typecheck (tsc --noEmit)
pnpm test     # Vitest suite (validation, 200-registration concurrency, QR, auth)
```

## Building for Production

```bash
pnpm build    # Builds client into dist/public and server bundle into dist/index.js
pnpm start    # Runs production server (requires NODE_ENV=production and DATABASE_URL)
```

## Deployment Requirements

1. Node.js 22+ (Node 24 recommended).
2. Provision a MySQL database and set `DATABASE_URL` in the deployment environment.
3. Run `pnpm db:push` (or `pnpm db:migrate`) so `registrations`, `participants`, `ideas` (including `theme`), `payments`, and `auditLogs` tables are created.
4. Run `pnpm build` and start the server with `NODE_ENV=production node dist/index.js`.
