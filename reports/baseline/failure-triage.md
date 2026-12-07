# Baseline Playwright failure triage

These are all 42 failing test results across the two requested runs, grouped by the same test and showing its affected viewport(s). Logs and Playwright error contexts are retained under `playwright-mobile.log`, `playwright-desktop.log` and `work\baseline\playwright-results`.

| Test (file:line) | Viewport(s) | Observed error | Category | Proposed fix |
|---|---|---|---|---|
| `/` accessibility (`e2e/accessibility.spec.ts:24`) | 390, 1440 | Serious axe `label-content-name-mismatch`: visible “For sale”/“To rent”/“Investment” text is excluded by `aria-label` “Buy”/“Rent”/“Invest”. | Real bug | Make each tab’s accessible name include its visible text; retain the axe regression. |
| `/properties.html` accessibility (`e2e/accessibility.spec.ts:24`) | 390, 1440 | Same serious tab-name mismatch. | Real bug | Same accessible-name correction. |
| Demo detail accessibility (`e2e/accessibility.spec.ts:24`) | 390 | Same serious tab-name mismatch; desktop passed. | Real bug | Same accessible-name correction. |
| Demo map accessibility (`e2e/accessibility.spec.ts:24`) | 390, 1440 | Same serious tab-name mismatch. | Real bug | Same accessible-name correction. |
| Demo catalogue accessibility (`e2e/accessibility.spec.ts:24`) | 390, 1440 | Same serious tab-name mismatch. | Real bug | Same accessible-name correction. |
| One sign-in control (`e2e/authentication-navigation.spec.ts:14`) | 390 | Click times out while the full-screen architectural loader intercepts the menu. | Real bug | Remove the 31.6s blocking intro or make it immediately non-blocking; retain the keyboard/touch journey. |
| Reduced-motion hero rotation (`e2e/hero-slideshow.spec.ts:70`) | 390, 1440 | Test expects `family-home` after one 15s tick; markup’s next slide is `apartments`. | Wrong assertion | Align expected order with the current slide sequence, or change the sequence only if product requirements call for it. |
| Hero image rotation (`e2e/hero-slideshow.spec.ts:98`) | 390, 1440 | Same expected `family-home`, received `apartments` after one interval. | Wrong assertion | Align the deterministic clock assertions with the actual slide order. |
| Hero pause/resume (`e2e/hero-slideshow.spec.ts:141`) | 390, 1440 | Same expected `family-home`, received `apartments`. | Wrong assertion | Align expected slide order; preserve pause/resume assertions. |
| Hero visibility resume (`e2e/hero-slideshow.spec.ts:161`) | 390, 1440 | Same expected `family-home`, received `apartments`. | Wrong assertion | Align expected slide order; preserve visibility timing coverage. |
| Hero image failure fixture (`e2e/hero-slideshow.spec.ts:186`) | 390, 1440 | Expected one loaded image, received zero; test allowlist targets obsolete `investor-30781823` filenames, while current hero sources use `selected-01-villa*.jpg`. | Wrong assertion | Update the route fixture to allow the current opening image and fail the other current slide URLs. |
| Final-correction screenshots (`e2e/public-site.spec.ts:64`) | 390 | Mobile menu interaction times out beneath the architectural loader. | Real bug | Fix the blocking intro; keep screenshot capture after the page is usable. |
| Support widgets (`e2e/public-site.spec.ts:141`) | 390, 1440 | Launcher click times out because the loader overlays the page. | Real bug | Fix the blocking intro and rerun the widget focus/close path. |
| Mobile navigation (`e2e/public-site.spec.ts:153`) | 390 | Menu click times out beneath the loader. | Real bug | Fix the blocking intro and retain the keyboard/touch path. |
| Mortgage estimate (`e2e/public-site.spec.ts:163`) | 390, 1440 | Calculator click times out beneath the loader. | Real bug | Fix the blocking intro; verify the calculation once controls are reachable. |
| Financial tools (`e2e/public-site.spec.ts:170`) | 390, 1440 | Tool click times out beneath the loader. | Real bug | Fix the blocking intro; then verify the yield calculation. |
| Deposit validation (`e2e/public-site.spec.ts:181`) | 390, 1440 | Calculator click times out beneath the loader. | Real bug | Fix the blocking intro; then verify the invalid-deposit message. |
| Property alerts (`e2e/public-site.spec.ts:190`) | 390, 1440 | Save-alert click times out beneath the loader. | Real bug | Fix the blocking intro; then verify the truthful persistence error state. |
| Advanced search state (`e2e/public-site.spec.ts:204`) | 390, 1440 | Rent-tab click times out beneath the loader. | Real bug | Fix the blocking intro; then verify URL/history restoration. |
| Search discoverability (`e2e/reconstruction.spec.ts:3`) | 390, 1440 | At the test’s 390×844 viewport, search button bottom is y=944.7px. | Real layout bug | Bring the search outcome into the initial viewport and assert in-viewport visibility rather than a hard-coded y threshold. |
| First catalogue card (`e2e/reconstruction.spec.ts:67`) | 390, 1440 | First card begins at y=1064.4px, beyond the tested fold. | Real layout bug | Bring the first result into the initial viewport and assert that user outcome without a magic pixel cutoff. |
| Rent budget search (`e2e/reconstruction.spec.ts:171`) | 390, 1440 | Rent-tab click times out beneath the loader. | Real bug | Fix the blocking intro; then verify the budget and payment-period explanation. |
| Land-specific filters (`e2e/reconstruction.spec.ts:180`) | 390, 1440 | Locator waits for “Minimum bedrooms”, but the rendered control is labelled “Bedrooms”. | Wrong assertion | Use the actual accessible label, then verify the control disappears after selecting Plot. |

The measured loader delay is 31,630ms after the initial document load; the test timeout is 30s. Thus the interaction failures are reproducible and not ordinary flaky timing. Desktop’s single skipped test is the mobile-only navigation guard.
