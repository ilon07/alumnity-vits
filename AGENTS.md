# Live Deployment & Security Guidelines

This repository is destined for **live production deployment**. Treat every code, route, and database change with a security-first, DevOps mindset.

## Core Rules
1. **Verify before modifying:** Always inspect existing types, foreign keys, RLS policies, RPCs, and callers before editing code or SQL.
2. **Never break live data:** Prefer additive, zero-downtime migrations (e.g., adding `public_id uuid DEFAULT gen_random_uuid() NOT NULL UNIQUE`) over destructive changes like altering integer primary keys or dropping columns.
3. **Enforce security in the database (RLS):** Never rely on client-side filtering or hidden UI routes for access control.
   - Keep Row Level Security (RLS) enabled on every table.
   - Default-deny (RLS enabled, no policies) is preferred for tables accessed only via `SECURITY DEFINER` RPCs.
   - Wrap `auth.uid()` and `public.auth_role()` in `(SELECT ...)` inside RLS policies for performance.
   - Check for RLS infinite recursion whenever one policy references another table.
4. **Protect secrets and tokens:**
   - Never expose `qr_token` in URLs, logs, analytics, or public error messages.
   - Never commit API keys, service role keys, or credentials.
   - Always treat client-provided QR payload fields (like `team`) as untrusted; look up authoritative data from the database using `qr_token`.
5. **Prevent ID enumeration in public URLs:** Use `public_id` (UUID) for user-facing routes rather than sequential integer IDs.
6. **Sync local schema vs. live Supabase:** When modifying `supabase_schema.sql`, always provide the exact `ALTER TABLE` / policy SQL to run in the live Supabase SQL Editor, and remind the user to verify the change with non-admin test accounts.

