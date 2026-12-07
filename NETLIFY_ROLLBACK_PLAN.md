# Netlify Rollback Plan

## Baseline

- Original commit: `618050b044f46d23d0dbcf694d9fb17e8ed2e2df`
- Original branch: `feature/phase4-implementation`
- Migration branch: `feat/netlify-migration`
- Existing Cloudflare deployment and DNS are retained until replacement verification and launch approval.

## Before DNS change

Back up Imbra DNS records, including TTL, MX, TXT, CNAME and subdomains. Export Netlify domain settings and screenshots.

## Roll back a Netlify deployment

In Netlify Deploys, select the last verified deployment and publish it again. Because DNS remains on Cloudflare until cutover, this only affects the Netlify site domain and previews.

## Roll back repository changes

The migration branch can be discarded or reset to the original commit. The Cloudflare remote deployment and old Git history remain available.

```sh
git switch feature/phase4-implementation
git merge --ff-only feat/netlify-migration
```

Do not run a merge or reset without approval. The first command only switches branches.

## Roll back DNS

Restore the exact backed-up Imbra records. Restore any Cloudflare website A/AAAA/CNAME records, while leaving MX, SPF, DKIM and DMARC untouched unless they were changed. Re-enable or restore DNSSEC according to the backup.

## SSL failure

Keep the Cloudflare deployment live. Remove only the newly configured custom domain if Netlify certificate provisioning fails. Recheck DNS authority and wait for propagation before retrying certificate provisioning.

## Authentication failure

Do not reset the Supabase database or RLS. Recheck production and redirect URLs in Supabase Auth. Restore the previous `SITE_URL` and the canonical `www` URL if changed.

## Email interruption

Do not change MX/TXT records. Verify the MX and sender DNS records remain intact. Recheck Supabase Edge Function secrets and Resend configuration. Fall back to the existing Cloudflare deployment only as a routing rollback, not a database reset.
