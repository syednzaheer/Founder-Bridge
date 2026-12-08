# FounderBridge Ideathon

Official web application for **FounderBridge Ideathon** (10 December 2026, 4:00 PM–7:00 PM IST, online).

## Features

- **Landing Page (`/`):** Event schedule, registration deadline (`10 December · 12:00 PM IST`), `Everything You Need` benefit cards, opportunity overview, six Ideathon themes, organizing team contact, and direct **Register Now** links to the official Google Form.
- **Customer Care (`/customer-care`) & FAQs (`/faq`):** Support contact cards and event/payment FAQs.
- **Light & Dark Theme:** Top-right pendant bulb toggle (`HangingBulb`) with persisted theme preference (`ThemeContext`).
- **Backend & Organizer Export:** Express + tRPC server serving the built React application, MySQL persistence via Drizzle ORM (with local SQLite fallback in development), and token-protected 5-sheet Excel export (`/api/admin/export`).

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 7, Wouter, Tailwind CSS v4, Framer Motion, Lucide Icons
- **Backend:** Node.js (22+), Express, tRPC, Zod, ExcelJS, Firebase Admin SDK
- **Database:** MySQL (`mysql2` + `drizzle-orm`), built-in `node:sqlite` for local development
- **Testing:** Vitest

## Folder Structure

```text
client/
  index.html                 # HTML entry point & favicon metadata
  public/                    # Static images, logos, favicons, and QR asset
  src/
    components/              # Shared components (SiteFooter, HangingBulb, ErrorBoundary, ui/)
    contexts/                # ThemeContext (light/dark mode)
    hooks/                   # Reusable React hooks
    lib/                     # tRPC client, payment helpers, utilities
    pages/                   # Home, InfoPages (CustomerCarePage, FAQPage), NotFound
    App.tsx                  # Client router and providers
    index.css                # Global styles and theme variables
server/
  _core/                     # Express server entry, Vite middleware, auth, tRPC context
  adminExport.ts             # Organizer Excel export HTTP endpoints
  exportExcel.ts             # 5-sheet ExcelJS workbook builder
  db.ts                      # MySQL connection pool
  localRegistrationDb.ts     # Development SQLite store
  registration.ts            # Registration validation and persistence logic
  routers.ts                 # tRPC procedures
  *.test.ts                  # Vitest test suites
drizzle/
  schema.ts                  # MySQL table definitions
  *.sql                      # Incremental Drizzle migrations
shared/                      # Shared constants, error classes, and types
```

## Setup

Install dependencies with `pnpm`:

```bash
pnpm install
```

Copy `.env.example` to `.env` and populate values as needed for your environment:

```bash
cp .env.example .env
```

### Environment Variables

See [`.env.example`](.env.example) for the complete template:

- `NODE_ENV`: `development` or `production`
- `PORT`: HTTP server port (defaults to `3000`)
- `DATABASE_URL`: MySQL connection string (`mysql://...`), required in production
- `ADMIN_EXPORT_TOKEN`: Organizer secret key for `POST /api/admin/export`
- `FOUNDERBRIDGE_LOCAL_DB_PATH`: Optional SQLite file path override in development
- `TEST_MYSQL_URL`: Optional disposable MySQL server URL for `server/mysql.e2e.test.ts`

## Development & Verification

Start the Express + Vite development server:

- **macOS / Linux:**
  ```bash
  pnpm dev
  ```
- **Windows PowerShell:**
  ```powershell
  $env:NODE_ENV="development"; npx tsx server/_core/index.ts
  ```

Run type checking, tests, and formatting:

```bash
pnpm check     # TypeScript check (tsc --noEmit)
pnpm test      # Run Vitest suite
pnpm format    # Format files with Prettier
```

## Production Build & Deployment

Build the client bundle (`dist/public`) and server bundle (`dist/index.js`):

```bash
pnpm build
```

Apply database migrations against your production MySQL database when deploying schema changes:

```bash
pnpm db:migrate
```

Start the production server:

```bash
pnpm start
```

A [`Dockerfile`](Dockerfile) is also included for containerized deployments (Node 22, `pnpm install --frozen-lockfile`, `pnpm build`, `node dist/index.js`).
