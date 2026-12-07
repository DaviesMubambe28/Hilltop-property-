# Combined staff workspace candidate (after Stage 2A)

Do not deploy this patch or apply migration 030 to the hosted project. The migration is a candidate and has not been executed on PostgreSQL. Test on a separate unlinked local Supabase instance, with the production notification scheduler isolated and no real staff or customer data. Backups must be restorable before hosted changes are approved.

## Scope

- Admin: atomic branch reassignment with expected branch checks and auth invitation/sign-in evidence (not proof of delivery, password setup or acceptance).
- Agent: created/assigned portfolio, loaded-record filters, read-only assigned follow-ups and personal notifications. Existing property editing and appointment flow preserved. Migration 029 remains administrator-only for CRM writes.
- Editor: existing unpublished page/article editing, page SEO fields, alternative text on in-review properties, own profile, notifications, and own recent audit events. Existing content review updates verify the returned fields and avoid concurrent submissions. Published CMS records remain administrator controlled.

## Remaining invitation lifecycle (not implemented)

The existing Edge Function invokes inviteUserByEmail before provisioning completes. Do not send real invitations until this is resolved. A complete lifecycle requires a server-owned invitation table, status transitions, expiry, single-use token validation, rate limits, audit events, safe retries, provisioning before delivery, and server-side revocation of old credentials. Use a dedicated test email sink; do not assume delivery from an API receipt. Validate concurrent acceptance versus revoke/resend and account activation before allowing real staff access. Do not implement resend as an unrestricted password reset or call account deactivation token revocation.

## Other deferred scope

Article SEO fields are absent from the existing schema; only page SEO fields are editable. New CMS drafts, media replacement/reordering, richer agent performance reporting, staff role changes and invitation lifecycle operations require additional work. Agent follow-up mutations are deliberately not enabled. Existing role policies beyond this migration need a full live security audit.

## Acceptance checklist

1. `npm run ci`, targeted `staff combined workspace` integration tests and full integration suite against synthetic fixtures.
2. Local migration replay, inspect functions, policies and effective grants. Verify migration 029 permissions unchanged.
3. Administrator reassigns a synthetic agent from branch A to B, checks both records, preserves activation, rejects stale branch and inactive branch; agent/customer/editor/anon cannot call the RPC.
4. Agent sees assigned/created properties and only assigned follow-ups; cannot edit another creator's draft, read another agent's private records, create notes or complete follow-ups.
5. Editor saves unpublished draft, rejects stale version and published updates; verify direct API publication/insert/delete denied, and admin retains access. Verify media alt text update only on in-review unpublished property and exact prior value. Verify audit attribution and own-only activity; no raw audit payload exposed. Verify agent/customer/anon cannot call editor RPCs.
6. Verify editor profile only changes own permitted name/phone, not role or activation.
7. Browser-to-local-Supabase persistence, mobile/desktop accessibility and regression checks; no release without explicit sign-off.

## Hosted grant reconciliation (migration 030 candidate)

Hosted inspection found no read grants on branches, pages, articles or audit_logs and a column-level UPDATE grant on agents.branch_id. The candidate now revokes that branch column grant, grants only staff branch lookup columns and administrator audit metadata, and grants CMS reads behind active admin/editor restrictive SELECT policies. It does not grant direct CMS mutations or raw audit payloads. The public About page and any future public CMS delivery require a separately scoped public-read review; this patch does not open anonymous access. Existing published content can still be read in the editor workspace but cannot be changed via the draft RPC.

Run `supabase/tests/staff_workspace_grants.sql` only on an isolated migrated test database. These catalog checks supplement, not replace, synthetic role-based behavioral tests and live browser verification. A dry run does not execute SQL. Do not apply to production merely because these assertions are present.

## Staff completion candidate addendum

Adds a scoped 30/90/365-day agent report (current status of assigned records created within the selected period, not sales or historical conversion), unpublished CMS draft creation, article SEO and full-gallery reordering with expected-order validation. Primary image is unchanged. New CMS content does not automatically appear on the public static website. No publication, raw audit payload, or direct table mutation grants are added. Creation uses a fixed client UUID within the open form; ambiguous responses require checking the content list before retrying. Gallery replacement and true sale/rental conversion require further schema and Storage workflow design. The existing invite endpoint is unchanged: secure lifecycle, provision-before-send, expiry, resend and revoke are not completed. Do not send real invitations.

Staging-only verification: create an empty, separate hosted project; never link the working production repository to it. Use a separate Supabase CLI workspace and copy migrations only. In that copy, replace the body of `dispatch_viewing_email_notifications()` in migration 026 with `BEGIN RETURN NULL; END;`, keeping its signature and the inactive scheduler. Ensure pg_cron exists in staging. Review all migrations for outbound requests and credentials; do not copy production secrets, Auth users, Storage or Edge Functions. After replay, run `supabase/tests/staff_workspace_grants.sql` (requires pgTAP) and `supabase/tests/staff_completion_behavior.sql` (plain SQL, requires completely empty Auth and disabled cron jobs). Both scripts roll back. The behavior script exercises branch sync, stale branch rejection, agent reporting isolation, editor article SEO, direct publication denial, stale draft rejection and customer denial. It does not cover all CRM, gallery, invitation or browser persistence behaviors. Run targeted `staff completion` browser tests and full CI. No production push or deployment until all acceptance gates pass.
