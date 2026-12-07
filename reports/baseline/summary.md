# Step 0 baseline

Captured 5 December 2026. No application code was changed.

## Done and verified

- `npm run ci`: lint, typecheck, 48 Vitest files / 343 tests, and production build passed. Raw output: [ci.log](ci.log).
- Public Playwright at the requested viewports: 69 tests per run. At 390×844: 46 passed, 23 failed. At 1440×900: 49 passed, 19 failed, 1 expected project skip. Logs: [playwright-mobile.log](playwright-mobile.log), [playwright-desktop.log](playwright-desktop.log); failure-by-failure evidence and proposed fixes: [failure-triage.md](failure-triage.md).
- Captured local above-fold and full-page screenshots at 360, 390, 768, 1024 and 1440px for home, properties, an unavailable detail route, the generic neighbourhood-guide route, diaspora, safety and insights. Normal-motion first-view captures expose the startup overlay; a separately labelled reduced-motion set shows the underlying layouts. The real detail page and a real neighbourhood guide could not be populated without owner-approved data.
- Measured the normal-motion startup overlay at 31,630 ms before it was removed. It blocks clicks and covers the page during the baseline first-view captures.
- Captured the same viewport screenshots for Homes Platinum and Broadleaf. Their `robots.txt` files allow access; no listing data was extracted.
- Lighthouse 13.7.0: 3 mobile (simulated Slow 4G, 4× CPU) and 3 desktop runs for each local page. JSON, HTML, and the median table are in [lighthouse/](lighthouse/); opportunity summary: [lighthouse-summary.html](lighthouse-summary.html).

## Local Lighthouse medians

| Page | Mode | P / A / BP / SEO | LCP | CLS | TBT | Transfer |
|---|---|---:|---:|---:|---:|---:|
| Home | Mobile | 84 / 100 / 100 / 100 | 3.11s | 0.000 | 385ms | 2.32MB |
| Properties | Mobile | 99 / 100 / 100 / 100 | 1.98s | 0.009 | 72ms | 0.98MB |
| Detail* | Mobile | 90 / 100 / 100 / 66 | 2.89s | 0.009 | 247ms | 0.30MB |
| Home | Desktop | 98 / 100 / 100 / 100 | 1.05s | 0.000 | 51ms | 4.63MB |
| Properties | Desktop | 100 / 100 / 100 / 100 | 0.59s | 0.022 | 0ms | 1.03MB |
| Detail* | Desktop | 97 / 100 / 100 / 66 | 0.59s | 0.113 | 0ms | 0.30MB |

`*` Detail was an honest unavailable-property state, not a real listing. Mobile home misses the requested performance, LCP, TBT and 2MB transfer targets. Detail-state SEO, mobile LCP/TBT and desktop CLS also miss their targets. No fix has been attempted before approval.

## Competitor coverage and limitations

- Pam Golding: both the supplied `www` host and apex host failed DNS resolution; robots, screenshots and Lighthouse could not be checked.
- Homes Platinum: robots allow access; screenshots captured. Only 1 of 6 Lighthouse attempts yielded a valid report (home/mobile); the remaining 5 returned `NO_FCP` for the homepage and all 6 results-page attempts returned `NO_FCP`. No comparable median is available.
- Broadleaf: robots allow access; screenshots captured. All 6 homepage Lighthouse runs succeeded. Results page yielded 1 of 3 mobile runs and all 3 desktop runs; failed attempts returned `NO_FCP`.
- Because competitor Lighthouse coverage is incomplete and one site is unreachable, no head-to-head superiority conclusion is supported.

Successful competitor scores (P/A/BP/SEO; medians only where all three runs succeeded):

| Site/page | Mode | Successful runs | Scores |
|---|---|---:|---:|
| Homes Platinum home | Mobile | 1/3 | 43/94/100/85 (single run, not a median) |
| Broadleaf home | Mobile | 3/3 | 39/82/96/83 |
| Broadleaf home | Desktop | 3/3 | 47/82/96/83 |
| Broadleaf results | Mobile | 1/3 | 40/80/96/92 (single run, not a median) |
| Broadleaf results | Desktop | 3/3 | 61/82/96/92 |

## Done but not verified

- Screenshot review of every captured image, full inventory completeness, live Supabase/RLS behavior, and owner-supplied business facts are not verified.
- Competitor user-task timing, listing-quality claims, and apples-to-apples comparative scoring are not measured.

## Blocked and needs owner input

- A real, approved property record and image are needed for a genuine detail-page baseline.
- Owner-approved area facts, photos and inventory are needed for a genuine neighbourhood-page baseline.
- Pam Golding measurements require DNS/site availability. Homes Platinum measurements need a repeatable browser paint response; do not infer scores from failed runs.
- Approval is required before proceeding to Work Package 1. No source fixes or later work packages have started.
