import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  from: vi.fn(),
  currentProfile: vi.fn(),
  builder: {
    select: vi.fn(),
    eq: vi.fn(),
    limit: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    single: vi.fn(),
  },
}));

vi.mock('../src/supabase', () => ({ requireSupabase: () => ({ from: mock.from }) }));
vi.mock('../src/services/auth', () => ({ currentProfile: mock.currentProfile }));

import { savePropertySearch } from '../src/services/properties';

const filters = {
  listingType: 'sale' as const,
  currency: 'USD' as const,
  maxPrice: 200_000,
  amenities: ['solar'],
  page: 1,
  pageSize: 8,
};
const activeSession = {
  user: { id: 'user-1' },
  profile: { id: 'user-1', is_active: true, role: 'customer' },
};

beforeEach(() => {
  vi.resetAllMocks();
  for (const method of Object.values(mock.builder)) method.mockReturnThis();
  mock.from.mockReturnValue(mock.builder);
  mock.currentProfile.mockResolvedValue(activeSession);
  mock.builder.limit.mockResolvedValue({ data: [], error: null });
});

describe('saved property alerts', () => {
  it('confirms the saved row belongs to the active user', async () => {
    mock.builder.single.mockResolvedValue({
      data: { id: 'alert-1', user_id: 'user-1', alert_enabled: true },
      error: null,
    });

    await expect(savePropertySearch('  Family homes  ', filters)).resolves.toBeUndefined();
    expect(mock.builder.insert).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 'user-1',
      name: 'Family homes',
      filters: expect.objectContaining({ currency: 'USD', maxPrice: 200_000, amenities: ['solar'] }),
      alert_enabled: true,
    }));
    expect(mock.builder.select).toHaveBeenCalledWith('id,user_id,alert_enabled');
  });

  it('does not save an alert for a guest or inactive account', async () => {
    mock.currentProfile.mockResolvedValueOnce(null);
    await expect(savePropertySearch('Family homes', filters)).rejects.toThrow('active account');
    expect(mock.from).not.toHaveBeenCalled();

    mock.currentProfile.mockResolvedValueOnce({ ...activeSession, profile: { ...activeSession.profile, is_active: false } });
    await expect(savePropertySearch('Family homes', filters)).rejects.toThrow('active account');
    expect(mock.from).not.toHaveBeenCalled();
  });

  it('does not claim success when the insert fails or returns no row', async () => {
    mock.builder.single.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    await expect(savePropertySearch('Family homes', filters)).rejects.toThrow('could not be confirmed');

    mock.builder.single.mockResolvedValueOnce({ data: null, error: null });
    await expect(savePropertySearch('Family homes', filters)).rejects.toThrow('could not be confirmed');
  });

  it('reconciles an exact prior alert instead of inserting a duplicate', async () => {
    mock.builder.limit.mockResolvedValue({
      data: [{
        id: 'alert-1', user_id: 'user-1', name: 'Family homes',
        filters: { amenities: ['solar'], currency: 'USD', listingType: 'sale', maxPrice: 200_000 },
        alert_enabled: true,
      }],
      error: null,
    });

    await expect(savePropertySearch('Family homes', filters)).resolves.toBeUndefined();
    expect(mock.builder.insert).not.toHaveBeenCalled();
  });
});
