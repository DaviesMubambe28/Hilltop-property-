# Competitive V1 candidate — acceptance contract

The goal is the best digital buying/renting journey for Hilltop's actual customers, not a claim of national ranking. This patch supersedes `hilltop-v1-public-quality.patch` and expects the V1 launch-safety checkpoint. Existing backend, staff permissions, migrations, and public APIs are preserved.

## Design and market decisions

- Navy, white/off-white and Hilltop yellow; yellow is used primarily for action and selection. Unobscured photography, editorial typography, hairline borders, a legible original logo, and a compact search-first mobile layout.
- Buy/Rent/Invest; actual ZMW budget ranges including K3,000–K6,500 and K6,500–K10,000. These are illustrative search bands, not a market price survey. Rental filtering matches the advertised numeric amount; the current backend does not normalize weekly and monthly rents. The UI explicitly explains the period. USD is an explicit advanced currency, not a silent conversion of kwacha presets.
- Keep meaningful local filters (borehole, solar, water tank, title deeds, land area) already supported by the backend. Show actual listing type and category-appropriate known facts. Keep exact prices/currencies and published periods. No invented verification, endorsements, team members or inventory.
- Retain five hero photos and move the existing accessible pause control beside the hero. Keep illustrative photo provenance. Resize/re-encode existing secondary slide assets, preserve original attribution. Prioritize the first image and do not claim measured Core Web Vitals from asset size alone.
- Keep existing enquiry/viewing actions, add the named assigned agent and contact action at the decision point. Use the shared company telephone fallback. Retain error/empty recovery and visual preview restrictions.
- Remove duplicate location photos and generic process strip; replace with useful ownership/renting guidance. Natural-language search is an optional disclosure, not an essential V1 promise.

## Verification gates

1. `npm run ci` (full lint, type checking, unit tests and production build).
2. `npm run test:integration -- --workers=1 --reporter=list -g "v1 public quality"` then full integration regression. Run public browser/hero/reconstruction suites too; the rent-label assertion now checks the more truthful advertised-price explanation rather than assuming all rents are monthly.
3. Capture rendered homepage, catalogue and detail on 360, 390, 768, 1440 px using approved mock/demo data. Check keyboard navigation and focus, screen-reader labels, 44 px touch targets, no horizontal overflow, no clipped prices, and no overlapping floating controls. Test slow connections and missing photographs. Verify purchase, rental, land and contact journeys.
4. On approved hosted test data, confirm search constraints reach Supabase, property price and availability are truthful, enquiries persist, and contact destinations belong to Hilltop. Test ownership/verification language and real business information. No test may create fake public listings or send unsolicited email.
5. Use the same device, network, tasks and inventory scenario against Pam Golding, Homes Platinum and Broadleaf. Ask independent Zambian buyers to find a home within a budget, locate land with relevant amenities, identify an agent, and request a viewing. Record completion rates, time, errors and perceived trust; no unsupported competitor score. Core Web Vitals target LCP ≤2.5s, INP ≤200ms, CLS ≤0.1 at the 75th percentile of real visits. Lab measurements are separate. WCAG 2.2 AA is the target; automated axe alone is not certification.

## Limitations of this candidate

Static Chromium previews with synthetic property markup are design evidence only. Full Vite build, browser regression, backend authorization, live property data and actual competitor visual/user testing remain pending. Neither 95% confidence nor national leadership is established by this patch. No deployment or database mutation is included.
