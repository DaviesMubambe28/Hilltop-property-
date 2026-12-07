# V1 public quality refinement

- Keep the five-image slideshow, labels and motion preference. Use left-aligned editorial typography and a consistent solid contrast scrim.
- Prioritise real inventory over generic process explanation; preserve existing search, featured collection, contact, location and category links.
- Increase visual weight of listing photographs, price typography, location and specification readability. Keep yellow for action/selection rather than price backgrounds.
- Preserve distinct empty/error states and featured retry. Scope image hydration to its own root; do not allow one collection to cancel another.
- Use the shared published company contact as the fallback for property calls. Confirm that company contact details and genuine inventory are approved before release.
- Put property specifications before the description; preserve gallery/lightbox and lead forms. Do not alter backend permissions or database migrations.
- Acceptance: CI, targeted `v1 public quality` browser tests on both viewports, full browser regression and rendered visual review. The synthetic fixtures do not verify live property inventory, actual calls or database authorization.
