# Phase 1 Migration and Release Plan

No migration in this repository was executed against hosted Supabase.

Proposed order:

1. `202611270004_profile_access_hardening.sql`
2. `202611270005_account_permissions.sql`
3. `202611270006_listing_workflow_hardening.sql`
4. `202611270007_agent_operational_access.sql`
5. `202611270008_property_media_hardening.sql`
6. `202611270009_viewing_integrity.sql`

Corrections prepared for follow-on integration:
- `004` includes `set_staff_activation`.
- `006` replaces `enforce_property_review_workflow` and removes editor property INSERT.
- `007` defines `finalize_property_draft` and revokes direct browser mutation of property images/amenities.
- `008` remains gated pending media cutover; it must not be applied independently.
- `009` recomputes appointment slots and validates proposed/confirmed times.

## Added prepared follow-on migrations

- `202611270010_storage_privacy_hardening.sql`: owner-submission storage and administrator-only verification storage/table policies.
- `202611270011_search_integrity.sql`: normalized land-area helper and versioned `search_property_ids_v2` RPC with explicit currency.

These migrations are not approved or applied. Migration 010 requires policy-name and grant reconciliation. Migration 011 requires existing search RPC compatibility and isolated replay.

Before migration, review schema-migration history and run `docs/PHASE-1-HOSTED-VERIFICATION.sql` as owner-authorized metadata-only diagnostics. Migration `008` is coordinated with application deployment because it changes `property-media` to private and published URLs require signed URL support. Migration `006` requires legacy listing reconciliation and must not silently change real published records.
