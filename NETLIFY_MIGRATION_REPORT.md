# Netlify Migration Report

## Status

Repository migration work has started on `feat/netlify-migration`. Live deployment and DNS changes were not performed.

## 1. Original architecture

Vite multi-page application with Cloudflare staging/runtime integration, Supabase backend and Supabase Edge Functions.

## 2. New architecture

Netlify static deployment for the Vite build, Netlify Functions for dynamic sitemap output, and Supabase for database, authentication, storage and Edge Functions.

## 3. Files created

- `NETLIFY_MIGRATION_AUDIT.md`
- `NETLIFY_DEPLOYMENT_GUIDE.md`
- `NETLIFY_ENVIRONMENT_VARIABLES.md`
- `NETLIFY_DNS_SETUP.md`
- `NETLIFY_ROLLBACK_PLAN.md`
- `NETLIFY_LAUNCH_CHECKLIST.md`
- `NETLIFY_MIGRATION_REPORT.md`

## 4. Files modified

- `netlify.toml`
- `.env.example`
- `package.json`
- `.gitignore`
- `.github/workflows/ci.yml`
- `eslint.config.js`
- `public/sitemap.xml`

## 5. Files removed

Obsolete Wrangler configurations, Cloudflare Worker entry sources, Cloudflare build/deploy scripts and Cloudflare-specific test scripts.

## 6. Cloudflare dependencies removed

The Wrangler npm dependency and Cloudflare Worker runtime sources are removed. Git history retains the prior deployment source for rollback.

## 7. Replaced functionality

- Property detail route routing.
- Property sitemap function.
- Preview noindex headers.
- Private route no-store headers.
- Security headers.

## 8. Netlify configuration

Node 24, `npm run build`, `dist`, `netlify/functions`, explicit property rewrite and `www` apex redirect.

## 9. Environment variables

Documented in `NETLIFY_ENVIRONMENT_VARIABLES.md`. No production credentials are included in repository files.

## 10–14. Verification

Baseline: 47 Vitest files and 339 tests passed; lint, typecheck and build passed.

Post-migration verification is pending final dependency lock cleanup, build, unit tests and browser testing.

## 15. Remaining risks

- Assigned Netlify hostnames and live DNS values are unavailable until Netlify site creation.
- Supabase dashboard redirect URLs require manual configuration.
- Preview and production UI verification require deployed URLs and browser access.

## 16. Deployment instructions

See `NETLIFY_DEPLOYMENT_GUIDE.md`.

## 17. DNS instructions

See `NETLIFY_DNS_SETUP.md`.

## 18. Supabase manual changes

Configure Site URL and redirect URLs for local development, Netlify preview and production domains. Use approved dashboard operations only. Do not run destructive migrations.

## 19. Rollback

See `NETLIFY_ROLLBACK_PLAN.md`.

## 20. Launch readiness

Not yet scored as production-ready until Netlify preview and DNS verification are completed.
