import { describe, expect, it } from 'vitest';
import { isConfirmedPublishedUpdate } from '../src/published-property';

const changes = { is_featured: false, show_on_homepage: true };
const row = { id: 'property-a', status: 'published', review_status: 'published', is_available: true,
  ...changes, updated_at: '2026-11-29T15:00:00Z', published_at: '2026-11-28T12:00:00Z' };
const confirmed = (value: unknown) => isConfirmedPublishedUpdate(value, 'property-a', changes);

describe('published property update confirmation', () => {
  it('accepts the atomic RPC JSON response', () => expect(confirmed(row)).toBe(true));
  it('rejects missing, primitive and array results', () => {
    for (const result of [null, undefined, true, [], [row], 'published']) expect(confirmed(result)).toBe(false);
  });
  it('rejects different property identities and unpublished states', () => {
    for (const result of [{ id: 'property-b' }, { status: 'draft' }, { review_status: 'approved' }, { is_available: false }]) {
      expect(confirmed({ ...row, ...result })).toBe(false);
    }
  });
  it('rejects mismatched homepage and featured flags', () => {
    expect(confirmed({ ...row, is_featured: true })).toBe(false);
    expect(confirmed({ ...row, show_on_homepage: false })).toBe(false);
  });
  it('rejects missing and invalid publication timestamps', () => {
    expect(confirmed({ ...row, updated_at: '' })).toBe(false);
    expect(confirmed({ ...row, published_at: null })).toBe(false);
  });
});
