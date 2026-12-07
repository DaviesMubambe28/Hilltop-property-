# Phase 1 Implementation Report

## Status

This report records local implementation and verification only. No hosted database or Edge Function was executed or changed.

## Baseline

- Branch: `feature/phase4-implementation`
- Starting HEAD: `411362c805cc4b84190fb6adcaf10718710dd43c`
- Baseline: 22 test files and 137 tests passing.
- Node: 24.19.0

## Implemented locally

- Hardened authentication return-path validation, including normalized and encoded unsafe paths.
- Added role-aware routing and verified active-profile routing for sign-in.
- Added workspace access helper and protected-workspace entry markup.
- Added explicit invitation route and changed Edge invitation redirect to `/accept-invite.html`.
- Added proposed migrations `004` through `009`; no hosted migration was applied.
- Added dashboard unavailable-metric helper and mutation-persistence helper.
- Replaced the listing editor transition with an explicit role model.
- Added public property second-query publication guards.
- Added Lusaka datetime formatting and private signed-property-media helper.
- Added safe `.env.example` placeholders, Node 24 `.nvmrc`, and disabled production source maps.

## Verification

- Local CI passed after the first implementation slice: 24 test files and 160 tests.
- Final CI passed: 24 test files and 160 tests; production build passed.
- Integration Playwright suite passed: 40 tests on mobile and desktop.
- End-to-end Playwright run initially found a missing-config heading regression and a 401 mock regression.
  The missing-config regression was corrected and its 2 focused tests passed. The sign-in mock fixtures
  were corrected and their 4 focused integration tests passed; the full integration suite then passed 40 tests.
- The full end-to-end run recorded 109 passing tests and 1 skipped test before the final missing-config fix;
  2 cases failed due to that fallback heading, and both passed in the focused rerun.
- Database, invite email, hosted Auth templates, and private media cutover remain BLOCKED pending an authorized isolated environment and owner approval.
- Phase 1B integration continued:
  - Migration 006 now replaces the property review trigger and removes editor INSERT policy.
  - Migration 007 now defines `finalize_property_draft` and revokes browser child-table mutations.
  - Migration 004 adds `set_staff_activation`; activation and role form handlers no longer use `set_staff_role` or direct profile branch updates.
  - Admin and agent/administrator draft forms use hidden versions and shared upload/finalization.
  - Private signed media no longer uses public URL generation in source; public asset fallback remains for approved local assets.
  - Account timeout stages, persisted profile/saved-item mutations and stable submission IDs are integrated.
  - Unit tests expanded to 173 tests across 29 files.
  - Final verification: 173 unit tests passed across 29 files; 111 public browser tests passed with 1 desktop-only skip; 48 mocked integration tests passed on mobile and desktop.
  - Database, Storage, hosted Auth, and Edge delivery remain BLOCKED.

## Milestone retry and privacy checkpoint — 28 November 2026

- Added shared draft recovery by stable client-generated ID and explicit ownership/state verification.
- Ambiguous upload responses now verify object listing; conflicting paths are abandoned for a fresh unique path.
- Recently viewed storage is guarded against corrupt, null, object-shaped, blocked and quota-failed storage.
- Saved-property insert/delete and agent profile updates now verify returned persisted rows.
- Added prepared migration `202611270010_storage_privacy_hardening.sql` for owner documents and administrator-only verification documents.
- Added prepared migration `202611270011_search_integrity.sql` with a land-area SQL helper and versioned currency-aware search RPC.
- No migration or hosted service was executed.
