# Netlify Deployment Guide

## Repository configuration

Create or select a Netlify site and connect it to `DaviesMubambe28/Hilltop-property-`.

Use:

- Production branch: the approved branch that contains the migration
- Build command: `npm run build`
- Publish directory: `dist`
- Functions directory: `netlify/functions`
- Node: 24
- Package installation: `npm ci`

The repository `netlify.toml` supplies these settings.

## Environment

Configure production variables from `NETLIFY_ENVIRONMENT_VARIABLES.md`. Use synthetic or approved staging values for deploy previews. Never use a Supabase service-role key as a `VITE_*` variable.

## Deploy

1. Push only after the owner approves the migration branch.
2. Connect the repository through Netlify's native GitHub integration.
3. Open a deploy preview and verify all `.html` routes and `/property/<known-slug>`.
4. Verify Supabase sign-in, public property data, image storage and an approved synthetic admin workflow.
5. Verify the sitemap and robots response.
6. Add the custom domain only after preview acceptance.
7. Configure DNS exactly as Netlify assigns for the site's domain connection.
8. Provisional production launch requires separate approval.

Do not remove or disable the existing Cloudflare deployment during these steps.
