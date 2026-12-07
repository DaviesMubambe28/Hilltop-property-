# Netlify Migration Audit

## Baseline

- Original branch: `feature/phase4-implementation`
- Migration branch: `feat/netlify-migration`
- Original commit: `618050b044f46d23d0dbcf694d9fb17e8ed2e2df`
- Baseline clean install: `npm ci` succeeded.
- Baseline quality: lint and typecheck passed; 47 Vitest files / 339 tests passed; production build passed.
- Working tree changes existed at baseline and were preserved on the migration branch.

## Architecture

The project is a Vite multi-page application, not a SPA-only application. Its build input contains public, authentication, account, and staff pages. `/property/:slug` is the only existing dynamic property detail route and is rewritten to `property.html`.

The application continues to use the existing Supabase project and Supabase Edge Functions. It does not use Supabase database-hosting changes for this migration.

## Cloudflare references

The repository contained:

- Wrangler configuration files and a Wrangler CLI dependency.
- Cloudflare Worker entry files for local, public preview, connected preview, and staging protection.
- Cloudflare-specific build and test scripts.
- Hardcoded staging `workers.dev` hostnames.
- A Cloudflare asset-routing and sitemap implementation.

Classification:

1. **Safe to remove:** Wrangler configs, Wrangler package dependency, Cloudflare-only build/deploy scripts, Cloudflare-only tests, local/connected/public/staging Worker entry files and Cloudflare lint configuration.
2. **Requires replacement:** static routing and dynamic property sitemap behavior, replaced by Netlify routing and `netlify/functions/property-sitemap.mjs`.
3. **Must temporarily remain for rollback:** Git history and the existing remote Cloudflare deployment remain unchanged. No rollback history was deleted.
4. **Must not remove:** Supabase, Supabase Edge Functions, Vite, the existing property inventory, RLS, authentication, storage, email delivery integrations and Google Analytics.

The Supabase `process-enquiry-notifications` and `process-viewing-notifications` functions use the generic term “worker” internally. They are scheduled Supabase Edge/notification workers, not Cloudflare Workers, and must remain.

## Replacement verification

- Netlify is configured for `npm run build` and `dist`.
- Node 24 is selected for Netlify and GitHub CI.
- `/property/:slug` uses an explicit Netlify rewrite.
- Unknown routes retain Netlify's 404 behavior.
- Static HTML routes remain direct `.html` files.
- Public property sitemap behavior is preserved through the existing Netlify Function.
- Preview and branch deployments receive `X-Robots-Tag: noindex, nofollow`.
- Private staff and account pages receive no-store and preview noindex headers.
