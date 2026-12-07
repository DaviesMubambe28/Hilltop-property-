# Phase 1 Security Verification

## Local implementation evidence

- Return-path validation rejects normalized protocol-relative paths, encoded separators, auth routes, and unsafe fallbacks.
- Sign-in requires a matching verified `getUser()` identity and active profile role.
- Workspace modules are loaded only after `requireWorkspaceRole()` authorizes the expected role.
- `accept-invite.html` disables session URL detection and uses explicit invite OTP verification.
- Proposed profile, account, agent, media, listing, CRM, and appointment migrations are staged without application.
- Phase 1B source integration includes no direct `set_staff_role` calls and no direct `property_images/property_amenities` mutations in admin/agent handlers.
- Signed media resolver does not cache bearer URLs across sessions.
- Database RLS, RPC, Storage, and Edge behavior remain unverified in an authorized isolated runtime.

## Blocked hosted verification

RLS behavior, inherited grants, migration history, Storage policies, invitation callback format, and service-role access cannot be confirmed locally. Run only an owner-authorized isolated database and staged Auth environment.
