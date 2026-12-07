# Baseline rerun summary

Recorded 6 December 2026 against the worktree present at the start of this task.

## Done and verified

- `npm run ci`: lint, typecheck, 52 Vitest files / 355 tests, and production build passed. Raw rerun output: [ci-rerun.log](ci-rerun.log).
- Mobile Playwright rerun: 67 passed, 5 failed, 72 total. Raw output: [playwright-mobile-rerun.log](playwright-mobile-rerun.log).
- Desktop Playwright rerun: 70 passed, 1 failed, 1 skipped, 72 total. Raw output: [playwright-desktop-rerun.log](playwright-desktop-rerun.log).
- Lighthouse rerun: 3 runs each for home, properties, and the demo detail route on both mobile and desktop. JSON and HTML reports: [lighthouse-rerun/](lighthouse-rerun/).

## Rerun Lighthouse medians

The rerun used the built preview for current-source measurements. The mobile `--preset=perf` reports did not include accessibility, Best Practices, or SEO category data; those categories remain "not measured" in this rerun and are covered by the earlier baseline JSON where present.

| Page | Mode | P/A/BP/SEO | LCP | CLS | TBT | Transfer |
|---|---|---:|---:|---:|---:|---:|
| Home | Mobile | 82/not measured/not measured/not measured | 3.11s | 0.000 | 465ms | 1.13MB |
| Properties | Mobile | 89/not measured/not measured/not measured | 3.19s | 0.009 | 161ms | 0.94MB |
| Detail preview | Mobile | 88/not measured/not measured/not measured | 3.03s | 0.000 | 289ms | 0.28MB |
| Home | Desktop | 81/100/100/100 | 1.06s | 0.346 | 76ms | 2.90MB |
| Properties | Desktop | 100/100/100/100 | 0.60s | 0.022 | 0ms | 0.99MB |
| Detail preview | Desktop | 100/100/100/66 | 0.77s | 0.030 | 0ms | 0.29MB |

## Playwright failure table

| File | Test name | Error | Root-cause category | Proposed fix |
|---|---|---|---|---|
| `e2e/accessibility.spec.ts:24` | Demo property detail accessibility | Visible “Request viewing” text is not included by `aria-label="Request a viewing for this property"` | Real bug | Make the accessible name contain the visible label or remove the conflicting label |
| `e2e/authentication-navigation.spec.ts:14` | Desktop and mobile show one customer sign-in control | Mobile navigation has no `Sign in` link | Real bug | Restore one consistent account entry in mobile navigation |
| `e2e/catalogue-chat-polish.spec.ts:3` | Catalogue photograph and chat launcher remain usable | `.catalogue-hero h1` is missing | Real bug or stale fixture | Verify the route markup and correct either markup or test; no visible placeholder |
| `e2e/public-site.spec.ts:4` | Dedicated public journeys load and expose working forms | `.catalogue-hero h1` is missing | Real bug or stale fixture | Verify the route markup and correct either markup or test |
| `e2e/public-site.spec.ts:204` | Advanced search state is shareable and restored | `Minimum bedrooms` is not findable | Real bug or wrong assertion | Use the actual control label or restore the omitted bedroom control |

The desktop rerun had one instance of the advanced-search failure; mobile rerun had that failure plus four others. Counts:

- Mobile: 67/72 passed, 5 failed.
- Desktop: 70/72 passed, 1 failed, 1 skipped.

## Existing baseline evidence

The repository also contains earlier full-viewport screenshots, Lighthouse reports, competitor reports, and axe evidence under [baseline/](.) and [competitors/](../competitors/). These were not recreated in this rerun and may predate the worktree changes now present.

## Done but not verified

- Exact 390×844 and 1440×900 rerun coverage for every test; the current Playwright config uses 320×900 for its mobile project, while individual tests set 390×844 or 1440×900 for specific cases.
- Competitor task timing and head-to-head criterion scoring.
- Real listing, neighbourhood, agent, office, verification, and owner-claim evidence.
- Full screenshot inventory against every defect.

## Blocked and needs owner input

- Real approved listing and detail content.
- Real approved neighbourhood facts and photographs.
- Business, licence, office, agent, testimonial, verification, and exchange-rate evidence.
- Pam Golding competitive measurement availability.

## Baseline gate

No application source fix was made. This task stops here pending approval before Work Package 1.
