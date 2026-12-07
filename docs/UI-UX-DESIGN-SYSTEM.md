# Hilltop UI/UX Design System

## Brand

- Preserve the original Hilltop Properties Zambia logo artwork.
- Navy: `#082C43`
- Yellow action accent: `#F7C928`
- Warm paper: `#FAF9F6`
- Hairline: `#E1E5E8`
- Navy text on yellow remains the primary high-contrast action pairing.
- Yellow is for primary actions, active states and short editorial rules—not large background fields.

## Shared tokens

The shared stylesheet provides both the existing Hilltop aliases and the `--hp-*` Ledger aliases:

- `--hp-navy`, `--hp-yellow`, `--hp-paper`, `--hp-line`, `--hp-ink`, `--hp-muted`
- `--hp-space-1` through `--hp-space-8`
- `--hp-gutter`, `--hp-content`, `--hp-radius`, `--hp-touch`
- `--hp-body`, `--hp-h1`, `--hp-h2`, `--hp-h3`, `--hp-speed`

Existing `--hilltop-*`, `--navy`, `--yellow`, `--line`, `--container` aliases remain in place for compatibility.

Continuation aliases use the owner-supplied exact scale:

- `--hp-border: #E1E5E8`
- `--hp-text-base: 1rem`
- `--hp-line-height: 1.6`
- `--hp-space-1: 4px`
- `--hp-space-2: 8px`
- `--hp-space-3: 12px`
- `--hp-space-4: 16px`
- `--hp-space-6: 24px`
- `--hp-space-8: 32px`
- `--hp-space-12: 48px`
- `--hp-space-16: 64px`

## Typography

- Display: Source Serif 4 with a local Georgia/serif fallback.
- Interface: Arial/Helvetica Neue and existing system-safe sans-serif fallbacks.
- Body copy uses readable line height and wraps naturally.
- Mobile headings use fluid but bounded sizes; they do not inherit desktop headline scale.

## Components

- `.hp-shell`, `.hp-grid`, `.hp-rule`: shared layout primitives.
- `.hp-action`, `.hp-action--primary`, `.hp-action--secondary`: 44px minimum touch actions.
- `.hp-control`, `.hp-field`: shared form primitives.
- `.hp-card`, `.hp-card-media`, `.hp-card-body`: catalogue primitives.
- `.hp-ledger`, `.hp-ledger-price`, `.hp-facts`: property price and category facts.
- `.hp-results-grid`: responsive catalogue grid.
- `.hp-status` and role-based status regions provide user feedback.

## Layout and interaction

- Desktop layout follows a 12-column editorial grid; mobile uses a 4-column grid and independent property layouts.
- The public mobile catalogue renders as full-width stacked cards rather than a desktop grid compressed horizontally.
- Sticky public navigation does not cover focus targets; main sections have header-aware scroll margins.
- Mobile filter controls use native dialogs, with Escape, explicit close, focus return and URL/form application semantics.
- The mobile property bar reserves safe-area and fixed-bottom spacing.
- Public floating chat closes with Escape and restores launcher focus.
- Reduced motion disables transitions and slideshow motion according to system preference.

## Accessibility

- Visible focus uses a 3px outline and 3px offset.
- Touch targets are 44px or larger where practical.
- Forms use real labels and field-level feedback.
- Dialogs require explicit accessible headings and close controls.
- Status uses `role="status"`; important failures use `role="alert"` or an equivalent prompt.
- Automated axe scans supplement, but do not replace, manual keyboard and zoom review.

