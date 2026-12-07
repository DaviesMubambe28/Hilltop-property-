# Baseline automated accessibility results

Source: `e2e/accessibility.spec.ts` in the mobile and desktop baseline runs; full node details are retained in the respective Playwright logs.

- Mobile: 11 of 16 page checks passed; 5 failed with one serious axe rule.
- Desktop: 12 of 16 page checks passed; 4 failed with the same serious rule.
- Rule: `label-content-name-mismatch`.
- Affected controls: listing tabs whose visible text is “For sale”, “To rent” and “Investment”, but whose accessible names are “Buy”, “Rent” and “Invest”.
- Affected routes: `/`, `/properties.html`, `/properties.html?preview=demo`, and `/properties.html?preview=demo&view=map` in both runs; the demo property detail route failed only on mobile.
- No other axe rule IDs appeared in either baseline log. This is automated test evidence, not WCAG conformance certification.
