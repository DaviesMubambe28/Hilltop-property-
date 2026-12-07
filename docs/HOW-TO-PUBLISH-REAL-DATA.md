# How to publish real Hilltop listing data

## Supabase schema

Use the existing `properties`, `locations`, `property_types`, `agents`, and `property_images` tables.

The public listing validator requires:

| Field | Requirement |
|---|---|
| `reference` | Non-empty reference ID |
| `title` | Non-empty title |
| `listing_type` | `sale`, `rent`, or `investment` |
| `property_type_id` | Published property type |
| `price` | Numeric price, or `null` for explicit price-on-request |
| `currency` | Three-letter currency code when a price exists |
| `location_id` | Published location with city/area context |
| `address` | Address or sufficiently specific city/area string |
| `description` | At least 50 characters |
| `agent_id` | Optional at draft stage; publishing requires phone or email contact route |
| `property_images` | At least 1 valid primary image; 8+ recommended |

## Import options

1. Add real rows with the Supabase SQL editor or migration seed, matching the existing table relations.
2. Keep synthetic/demo rows only in local/staging seed data.
3. Run the existing database tests and property publication workflow.
4. Upload listing photographs through Supabase Storage and create `property_images` rows with a primary image.
5. Preview through the owner-approved staff workflow; do not enable `preview=demo` in a production build.

`import.meta.env.DEV` is the only demo gate. Production builds cannot enable demo catalogue data.

## Before publishing

- Complete the listing editor.
- Add at least one valid photograph.
- Verify city/area and contact details.
- Add a 50-character minimum description.
- Check the completeness score and to-fix list in the admin editor.
- Publish only after the completeness validator returns `ready to publish`.
