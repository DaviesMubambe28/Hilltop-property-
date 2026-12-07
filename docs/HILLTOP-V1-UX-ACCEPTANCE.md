# Hilltop V1 public experience acceptance

Scope: public browsing only. Preserve the current connected backend, existing role restrictions, logo, palette, hero slideshow, content, and main-domain DNS. Do not deploy from this package. Public staging uses the real database; no test submissions, account creation, property edits, or deletion without separate authorization and recovery safeguards.

## Implementation and evidence
- Shared type/spacing: reinforce existing Source Serif 4 and UI font tokens, 4/8/12/16/24/32 spacing, readable labels, 44px control targets. Inspect at 200% zoom and 320px viewport.
- Property cards: real listing photos only, clear title/location, price and facts, consistent crop, explicit missing photo state. Never use a stock or generated photo as a listing. Company-owned hero/category assets require a verified source, owner permission, and appropriate crop/alt text before replacing illustrative assets.
- Filters: existing advanced dialog, correct quick-field order, mobile bottom sheet, clear/apply, keyboard Escape, currency and rental period semantics preserved. Test URL/history and all filters with sufficiently diverse inventory; one live listing does not demonstrate all combinations.
- Detail: single-photo layout, unavailable signing results excluded from the gallery, preserve alt-text pairing, long-description layout, responsive facts, clear primary viewing action, readable enquiry/viewing forms. Keep contact and WhatsApp available. Existing form validation/idempotency preserved.
- States: readable loading, no results, failed fetch, and no photograph. Check offline and recoverable request failures separately.
- Device audit: desktop 1440×1000; mobile 390×844; small mobile 320×740; slow mobile 390×844 with 150ms latency, 1.6Mbps down, 0.75Mbps up and 4× CPU slowdown. Screenshots and axe results are written under work/ux-audit. Lab LCP, CLS and observed maximum event latency are diagnostics, not field INP. Review screenshots visually and rerun after changes.
- Accessibility: automated axe WCAG 2.2 AA tags plus manual keyboard, focus order, screen reader, contrast, 200% zoom, touch-target and error announcements. Target no serious or critical unresolved issues; automated scores do not prove conformance.
- Performance: field Core Web Vitals targets at p75 LCP ≤2.5s, INP ≤200ms, CLS ≤0.1; do not infer field passing from synthetic runs. Use Lighthouse/DevTools for repeatable lab tests and field data when available. Repeat three cold runs per page/device and compare medians.

## Independent usability protocol (not yet conducted)
Recruit 5–8 people independent of implementation, including mobile-first users, an older visitor and a property seeker using slower mobile internet. Ask them to find a rental within budget, identify a listing’s location and price/payment period, browse photographs, compare two suitable listings (if inventory allows), and find a viewing/enquiry action. On the live production-connected preview, stop before submission. Use a synthetic/local environment for actual submission/retry testing. Do not coach; record task completion, time, confusion points and user feedback. Investigate any blocked task or misleading price/verification/photo claims before launch. Repeat with fixes; track issue severity, screenshot, owner, status and retest result. Do not claim independent testing from developer self-review.

## Launch gate
No critical or high-severity blockers in public search, listing details, forms, keyboard navigation or mobile interactions; no broken images or misleading listing data; stable URL/filter behavior; complete role-isolation/recovery checks before live write testing. No change to DNS, Supabase configuration, privileged keys, analytics or staff release gates from this package.
