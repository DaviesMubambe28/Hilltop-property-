# Hilltop visitor route checklist

Updated 2026-12-07 after the inventory-led homepage and category-route pass.

| Route / journey | Status | Notes |
| --- | --- | --- |
| `/` | Complete | Approved hero retained; sale/rental collections are live, capped and deduplicated; Land & farms module is inventory-aware. |
| `/properties.html` | Complete | Shared search, filters, list/map controls, pagination, empty and recovery states. |
| `/properties.html?listing=sale` / `?listing=rent` | Complete | Transaction remains separate from property type; full matching results remain reachable. |
| `/properties.html?category=plot&listing=all` | Complete | Land & plots destination spans supported transaction modes, with a category-specific introduction and honest empty state. |
| `/properties.html?category=farm&listing=all` | Complete | Farms destination spans supported transaction modes, with a category-specific introduction and honest empty state. |
| `/property/:slug` and `/property.html` | Complete | Shared detail/gallery/enquiry/viewing flow; structured facts and context preserved. |
| `/neighbourhood-guides.html`, `/neighbourhood/:slug` | Complete | Area browsing and individual guide routes use shared shell and real listing links. |
| `/about.html` | Complete | Brand, story, contact route and shared navigation. |
| `/sell.html` | Complete | Owner enquiry flow with supported fields and validation. |
| `/invest-from-abroad.html` | Complete | Remote enquiry route and Zambia-time context. |
| `/contact.html` | Complete | Contact alternatives and enquiry form. |
| `/saved.html` | Complete | Guest shortlist persistence, remove controls and unavailable/empty states. |
| `/compare.html` | Complete | Comparison is limited to supported saved selections. |
| `/sign-in.html`, `/sign-up.html`, `/forgot-password.html`, `/reset-password.html`, `/accept-invite.html`, `/sign-out.html` | Complete | Existing auth boundaries retained; shared visual tokens loaded through `styles.css`. |
| `/account.html` | Complete | Authenticated account boundary retained; profile, saves, alerts and requests remain scoped. |
| `/resources.html`, `/how-to-buy-and-rent-safely.html`, `/insights.html` | Complete | Guides, policy/help content and calculator entry points retain substantive content. |
| `404` / unavailable property / failed search | Complete | Helpful return-to-browse paths, distinct empty/error/retry messaging. |

## Editorial rationale

The current published inventory is small and currently supports clearly populated sale and rental collections (up to three and three cards respectively, with the visible set capped by the homepage rules). No confirmed active farm or vacant-land supply was assumed from titles, acreage or photographs. Land & plots and Farms therefore use a compact two-tile discovery module: counts and actions are updated from canonical property-type slugs, while zero-stock destinations say “Enquire” and the results pages remain honest. If verified category supply grows, the same routes can expand without changing the approved hero.

## Checks and dependencies

The CI suite and the homepage audit cover responsive widths, overflow, accessibility, saving/removal, detail/enquiry context, mobile filters, empty inventory, failed requests and retry states. Remaining dependencies are live delivery confirmation for enquiries/viewings, cross-device account shortlist synchronisation, Core Web Vitals/conversion measurement and a full manual assistive-technology pass.
