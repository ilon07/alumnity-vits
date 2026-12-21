# Security Review Summary

Date: 2026-12-21

## Findings

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | schema.sql | 1478-1490 | Users could update their own role through direct PostgREST requests because the role-change trigger was defined but never attached. | 10/10 |

## Remediation

- Added a `BEFORE UPDATE` trigger on `public.users` to enforce `prevent_self_role_change()`.
- The trigger is included in the Supabase migration and fresh-schema scripts.
- Direct team-table writes are revoked for `PUBLIC`, `anon`, and `authenticated`.
- Team mutations are server-authoritative RPCs that use `auth.uid()`, row locks, active-registration checks, event-status checks, and team-size checks.
- Invite codes are 64-bit random values. Only a SHA-256 hash is used for lookup; an encrypted copy is decrypted only by captain-authorized RPCs.
- The team invite encryption key is generated in Supabase Vault, not shipped to the Angular client.
- Team RPC execution is granted only to `authenticated`; helper functions are revoked from callers.
- Registration cancellation removes ordinary membership and blocks cancellation by a team captain until captainship is transferred.

## Residual Operational Requirements

- Apply the new Supabase migration to the deployed project before releasing the team UI.
- Confirm that Supabase Vault and `pgcrypto` are available in the target project.
- Rotate the team invite encryption key through the operational secret-management process if it is ever exposed.
