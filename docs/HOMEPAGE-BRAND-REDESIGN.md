# Hilltop homepage brand redesign

## Direction

The second design pass uses the actual Hilltop logo as its starting point. The cropped presentation PNG removes transparent canvas only; the original logo artwork remains untouched. Deep blue makes the first screen recognisably Hilltop, a licensed property photograph carries the hero, yellow identifies the primary search action, green marks the human guidance panel, and one cyan arc echoes the logo. The photograph is clearly labelled editorial and is not presented as a live listing.

The hierarchy is search first: header, photographic hero with integrated search, independent sale and rental sections, local area discovery, human contact and process, then owner and abroad services. The Saved page shares this visual system. The card leads to a permanent property URL where enquiry and viewing actions have the correct listing context.

## Tokens and components

| Token | Value | Use |
| --- | --- | --- |
| Interface blue | `#243BDD` | Services band, links, focus |
| Deep blue | `#121C57` | Hero overlay, selected tabs, dark surfaces |
| Logo green | `#39600A` | Small process accents |
| Search yellow | `#E7CC08` | Main search and primary detail action |
| Logo cyan | `#00D7FE` | Single arc and small hero accent |
| Text / secondary | `#14213D` / `#5C677D` | Body hierarchy |
| Surface / border | `#F4F7FB` / `#DDE4EC` | Light backgrounds and dividers |

The interface uses Segoe UI with Arial fallback, a 1240px desktop container, 18px phone gutters, 16px card radius, 10px controls and visible 3px keyboard focus. Reused components are the shared header/footer, Buy/Rent search, mobile filter dialog, property card, location card, short process, service band, device shortlist and returning-visitor panel. The new design CSS is isolated in `homepage-brand.css`, with `brand-continuity.css` for search/detail pages.

## Real interactions and states

- Homepage selection queries the canonical live result independently for sale and rent, deduplicates by listing ID, and shows up to three cards per section in source order. The current catalogue exposes three sale listings and two rentals exactly once; each section links to its complete filtered catalogue.
- Buy/Rent, city/neighbourhood, type, budget and supported advanced filters keep shareable search URLs. Changing transaction mode clears incompatible budget values. A rental budget filters the advertised amount; unknown rental periods are disclosed and are not silently described as monthly.
- Card price, location, recorded facts and picture are real data. Missing structured facts say so. Cards have one detail action and a separate save control. Detail pages retain current gallery, contact, viewing and enquiry services.
- Guest saving persists in local storage with immediate button and header-count feedback. `/saved.html` rechecks each listing, with empty, unavailable and request-failure states. Demonstration listings cannot be added. Cross-device account synchronisation is not included in this release.
- The last submitted live search and recently viewed properties appear only after activity on that device. Visitors can clear that history. Opening a listing preserves a route back to the remembered search.
- The existing loading, no-result, empty-catalogue, failed-request, retry, missing-image and submission-feedback states remain in use. A successful enquiry or viewing is reported only after the existing service confirms it.

## Reviewable previews

- Desktop full page: `reports/homepage-redesign/homepage-1440.png`
- Desktop first screen: `reports/homepage-redesign/homepage-screen-1440.png`
- Mobile full page: `reports/homepage-redesign/homepage-390.png`
- Mobile first screen: `reports/homepage-redesign/homepage-screen-390.png`
- Saved page: `reports/homepage-redesign/saved-desktop-1440.png`
- Property detail: `reports/homepage-redesign/property-detail-1440.png` and `property-detail-390.png`
- Browser audit: `reports/homepage-redesign/audit.json`

## Validation and limits

`npm run lint`, `npm run typecheck`, 376 unit tests and the production build pass. The live-data browser audit checks 320, 360, 390, 768, 1024 and 1440 CSS px without horizontal overflow. It verifies all three sale cards and both rental cards, real photos, detail context, guest save/removal, recent activity, mobile filtering, back navigation, keyboard Escape/focus, empty and failed request recovery, and image fallback. Automated axe checks on desktop, mobile, Saved and the filter dialog report zero violations. These selected checks do not establish complete WCAG 2.2 AA conformance.

No enquiry, viewing, alert or authenticated account mutation was sent during testing. Actual message delivery, cross-device shortlist sync, manual assistive-technology and zoom review, and field LCP/INP/CLS remain unverified. Performance and conversion targets are goals, not measured claims. This change has not been deployed and made no database writes.

## Content and operations checklist

- Confirm the rental period for references `0023` and `004`; both advertise ZMW 6,500 without a confirmed period.
- Complete neighbourhood/address and a responsible contact route for all five published records. The authoring completeness check currently flags these gaps. The public site uses the recorded city and company contact in the interim.
- Confirm structured area and property facts for the price-on-request estate (`001`), and missing room/area facts for other records where applicable. Do not infer them from titles or photography.
- Provide genuine team photographs, confirmed names, roles and branch contact routes for a future human trust panel. The current version uses the verified company number and avoids invented agents.
- Maintain the existing guides and confirm whether video viewings, property management and account alerts are operational before promoting those services more prominently.
- Verify all listing photographs, crop choices, alt text and permission for ongoing publication.

## Comparative evaluation

Recruit users across phone and desktop and ask the same neutral tasks on Hilltop, [Pam Golding Zambia](https://www.pamgolding.co.zm/), [Homes Platinum](https://www.homesplatinum.co.zm/) and [Broadleaf Homes](https://broadleafhomes.co.zm/): find a property within a budget, explain its price basis, save or note a candidate, and identify how to enquire. Use each site's actual inventory rather than forcing identical listings. Record task completion, errors, price-period comprehension, ease of enquiry, time on task and qualitative feedback. Gather real observations before claiming Hilltop leads the market.
