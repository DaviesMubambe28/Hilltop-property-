# Netlify DNS Setup

No DNS records or Netlify nameservers are changed by this repository migration.

## Canonical domain

The existing sitemap and public metadata use `https://www.hilltopproperties.co.zm`. Keep `www` as the canonical/primary domain and redirect the apex to `www`.

## Imbra DNS procedure

1. In Netlify, create or open the site and add both `hilltopproperties.co.zm` and `www.hilltopproperties.co.zm` as custom domains.
2. In Imbra DNS management, export or screenshot every existing record and preserve the exact MX, SPF, DKIM, DMARC, CNAME and TXT values.
3. Preserve the existing Imbra domain registration and request restoration of Imbra-only nameservers only if Imbra had changed or delegated them.
4. Verify authoritative nameservers with a DNS lookup tool before changing website records.
5. In Netlify domain management, use the exact hostname and record instructions assigned to this site. Do not invent or assume a Netlify hostname.
6. Configure the apex and `www` records according to Netlify's external-DNS instructions. Typical choices are Netlify DNS-provided A/ALIAS data for apex and a CNAME for `www`, but the values must come from the site dashboard.
7. Leave email records unchanged. Do not replace MX, SPF, DKIM or DMARC records with Netlify values.
8. Preserve unrelated subdomains and their targets.
9. Back up and document DNSSEC status. If DNSSEC is enabled at the registrar, update or disable it carefully in coordination with Imbra; do not create a DNSSEC mismatch.
10. Wait for propagation and verify apex and `www` resolve to the Netlify deployment.
11. Provision HTTPS from Netlify after DNS verification.
12. Verify `http` and apex requests redirect to `https://www.hilltopproperties.co.zm`.
13. Test email sending and receiving after the DNS cutover.

Live DNS changes require explicit owner approval.
