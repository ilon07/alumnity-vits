# ALUMNITY: An Alumni Registration and Check-In App

**VITS Alumni Event Management System** — an Ionic 8 + Angular 19 + Capacitor 7 web and Android application backed by Supabase (PostgreSQL 17, Auth, Row Level Security, SQL functions, and an analytical star schema).

VITS AlumnITy streamlines the end-to-end alumni event loop: **sign up once**, **register with one tap**, **receive a QR ticket**, **check in at the door (online or offline)**, and **track registrations, attendance, revenue, and alumni trends** on an admin dashboard.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend (Web & Android)** | Ionic 8 (`@ionic/angular`), Angular 19 (standalone components), Capacitor 7 |
| **Backend & Database** | Supabase — PostgreSQL 17, Supabase Auth (Custom Access Token Hook), Row Level Security (RLS), PL/pgSQL functions & audit triggers |
| **Analytics / Warehouse** | Dedicated `analytics` schema (`dim_date`, `dim_event`, `dim_user`, `fact_registration`) refreshed via `analytics.run_etl()` |
| **Offline / NoSQL Storage** | Browser / WebView **IndexedDB** (`alumnity-storage`, store `preferences`) via `StorageService` for offline attendee cache and pending check-in queue |
| **QR Scanning & Generation** | `@capacitor-mlkit/barcode-scanning` (Android), `html5-qrcode` (web), `qrcode` (QR PNG generation) |
| **Automated Backups** | GitHub Actions daily `pg_dump` workflow (`.github/workflows/supabase-backup.yml`, 02:00 UTC, 90-day artifact retention) |

---

## Roles & Modules

| Role | Route Shell | Capabilities |
| :--- | :--- | :--- |
| **Alumni** | `/tabs` | Sign up and manage profile, browse listed events, one-tap registration, view QR tickets under **My Tickets**, and download tickets as PNG. |
| **Admin** | `/admin` | Monitor **Dashboard** KPIs and BI charts, refresh analytics, create/edit/close/reopen/finalize events, review past events, and view/export read-only attendee lists (CSV). |
| **Volunteer** | `/volunteer` | Open listed events, cache attendee lists for offline use, scan QR tickets or use Manual Lookup, record on-site fee payment at check-in, mark attendees as cancelled, finalize events, and sync offline check-ins via **Sync Status**. |

---

## Screenshots

### Admin Workspace (Web)
| Admin Dashboard & KPIs | Event Management |
| :---: | :---: |
| ![Admin Dashboard](evidence/app/fig5_reporting_view.png) | ![Admin Events](evidence/app/fig4_admin_events.png) |

### Alumni & Volunteer Views (Mobile)
| Events | QR Ticket | Door Scanner | Sync Status |
| :---: | :---: | :---: | :---: |
| <img src="evidence/app/E-APP-02/events_list.png" alt="Alumni Events" width="210" /> | <img src="evidence/app/E-APP-03/qr_ticket_download.png" alt="QR Ticket" width="210" /> | <img src="evidence/app/E-APP-07/scanner_manual_lookup.png" alt="Volunteer Scanner" width="210" /> | <img src="evidence/app/E-APP-08/sync_status.png" alt="Sync Status" width="210" /> |

<details>
<summary><strong>System Architecture & Database Diagrams</strong></summary>

#### System Architecture
![Final System Architecture](evidence/architecture/fig1_architecture.png)

#### Entity-Relationship Diagram (ERD)
![Final ERD](evidence/database/fig2_erd.png)

</details>

---

## Project Structure

```text
Alumnity/
├── src/
│   ├── app/
│   │   ├── app.routes.ts          # Role-guarded routes (/tabs, /admin, /volunteer)
│   │   ├── components/            # Shared shell, header, and sync-status components
│   │   ├── core/
│   │   │   ├── guards/            # role.guard.ts
│   │   │   ├── repositories/      # Abstract services + Supabase & Mock implementations
│   │   │   └── storage.service.ts # IndexedDB wrapper (alumnity-storage)
│   │   └── pages/                 # Alumni, Admin, Volunteer, and Shared pages
│   └── environments/
│       └── environment.ts         # Supabase URL, publishable anon key, useMock toggle
├── schema.sql                     # Full PostgreSQL 17 schema dump (public + analytics)
├── migration.sql                  # Fresh-project migration script for Supabase
├── seed.sql                       # Synthetic Supabase seed (2,000 users, 24 events, 10,000 regs)
├── .github/workflows/
│   └── supabase-backup.yml        # Daily 02:00 UTC database dump workflow
└── evidence/                      # Automated test scripts, logs, diagrams, and app screenshots
```

---

## Getting Started

### Prerequisites
- **Node.js** (v20+) and **npm**
- **Angular CLI 19** / **Ionic CLI**
- **Android Studio** *(only required for Android builds)*
- A **Supabase** project on PostgreSQL 17 *(or use Mock Mode locally without a backend)*

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment
Edit `src/environments/environment.ts`:
```ts
export const environment = {
  production: false,
  useMock: false, // set true to run locally with built-in mock data
  supabaseUrl: 'https://<your-project>.supabase.co',
  supabaseAnonKey: '<your-publishable-anon-key>',
};
```
> **Security note:** Never put `DATABASE_URL` or the Supabase `service_role` key in client code.

### 3. Run Locally (Web)
```bash
npx ng serve          # or: ionic serve
```
Open `http://localhost:4200/`.

- **Mock Mode (`useMock: true`):** Built-in demo accounts use password `demo1234`:
  - Admin: `admin@plv`
  - Volunteer: `volunteer@plv`
  - Alumni: `test@plv`

### 4. Build for Android (Capacitor)
```bash
npm run build
npx cap add android   # first time only
npx cap sync
npx cap open android
```

---

## Database & Analytics Setup (Supabase)

1. **Apply schema:** Open the Supabase SQL Editor on a new project and run `migration.sql` (creates `pg_trgm`, enums, tables, indexes, RLS policies, functions, triggers, and the `analytics` schema).
2. **Configure Auth hooks (Supabase Dashboard):**
   - Attach an `AFTER INSERT` trigger on `auth.users` calling `public.handle_new_user()`.
   - Enable the **Custom Access Token Hook** pointing to `public.custom_access_token_hook`.
3. **Populate `analytics.dim_date`** before running the first dashboard refresh:
   ```sql
   INSERT INTO analytics.dim_date (date_key, full_date, year, month, day)
   SELECT to_char(d, 'YYYYMMDD')::int, d::date,
          extract(year FROM d)::int, extract(month FROM d)::int, extract(day FROM d)::int
   FROM generate_series('2023-01-01'::date, '2028-12-31'::date, '1 day') d
   ON CONFLICT DO NOTHING;
   ```
4. **Promote the first admin:** Sign up through the app, then run:
   ```sql
   UPDATE public.users SET role = 'admin' WHERE email = '<admin-email>';
   ```
   Subsequent role changes can be made via `SELECT public.admin_set_user_role('<user-uuid>', 'volunteer');`.
5. **Optional synthetic seed:** Run `seed.sql` in the SQL Editor to populate 2,000 test users, 24 events, 10,000 registrations, and check-in logs.

---

## Automated Backups

`.github/workflows/supabase-backup.yml` runs daily at **02:00 UTC** (and supports manual `workflow_dispatch`):
- Add your Postgres connection string as the GitHub repository secret **`DATABASE_URL`**.
- The job runs `pg_dump --format=custom --no-owner --no-privileges` and uploads `backup.dump` as a GitHub Actions artifact retained for **90 days**.

---

## Testing & Verification Evidence

All verification scripts, logs, execution plans, and module screenshots are organized under [`evidence/`](evidence/README.md).

### NoSQL (IndexedDB `StorageService`) Tests
```bash
npx vitest run evidence/nosql/storage.test.ts
```

### Database Test Suites (Local PostgreSQL 16/17)
Requires a local PostgreSQL instance (e.g., `docker run -d --name alumnity-pg -e POSTGRES_PASSWORD=postgres -p 5433:5432 postgres:16`) and `psycopg2-binary`:
```bash
cd evidence/scripts
./reset_db.sh
python3 run_security.py     # RLS, RBAC, SQL injection, audit triggers, CHECK constraints
python3 run_perf.py         # EXPLAIN (ANALYZE, BUFFERS) before/after index benchmarks
python3 run_recovery.py     # pg_dump / pg_restore & MD5 table checksum verification
python3 run_dist.py         # Offline two-phone sync conflict & 60-client concurrency test
python3 run_etl.py          # Warehouse ETL row-count, revenue, and idempotency checks
python3 run_fr.py           # DB-level sign-up trigger, token hook, and finalize_event checks
python3 run_rls_proto.py    # JWT/RLS query overhead benchmark
```
