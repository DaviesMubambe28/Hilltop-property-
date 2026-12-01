import { describe, expect, it } from 'vitest';
import { branchValue, staffPreviewAllowed } from '../src/launch-scope';

describe('V1 release scope', () => {
  const url = 'https://hilltop-test.invalid';
  const key = 'synthetic-public-test-key-only';
  it('enables preview only for an explicitly enabled synthetic environment', () => {
    expect(staffPreviewAllowed(url,key,'true')).toBe(true);
    expect(staffPreviewAllowed(url,key,undefined)).toBe(false);
    expect(staffPreviewAllowed('https://gqeysaqfholtxkkbvemy.supabase.co',key,'true')).toBe(false);
    expect(staffPreviewAllowed(url,'other-key','true')).toBe(false);
  });
  it('preserves a branch when the lookup failed even if a value was submitted', () => {
    expect(branchValue('branch-1',false,null)).toBe('branch-1');
    expect(branchValue('branch-1',false,'branch-2')).toBe('branch-1');
    expect(branchValue(null,false,'branch-2')).toBeNull();
  });
  it('allows an explicit branch change only when lookups are available', () => {
    expect(branchValue('branch-1',true,'branch-2')).toBe('branch-2');
    expect(branchValue('branch-1',true,'')).toBeNull();
  });
});
