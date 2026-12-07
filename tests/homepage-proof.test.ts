import { describe, expect, it } from 'vitest';
import { configuredProofItems } from '../src/homepage-proof';

const emptyConfig = {
  business: {
    yearsInBusiness: { value: null, placeholder: true },
    propertiesSoldOrLet: { value: null, placeholder: true },
    professionalLicence: { value: null, placeholder: true },
  },
  offices: {
    lusaka: { address: null, openingHours: null },
    livingstone: { address: null, openingHours: null },
  },
};

describe('homepage proof bar', () => {
  it('does not render generic or placeholder claims', () => {
    expect(configuredProofItems(emptyConfig)).toEqual([]);
  });

  it('shows only populated, non-placeholder, measurable business details', () => {
    expect(configuredProofItems({
      ...emptyConfig,
      business: {
        ...emptyConfig.business,
        yearsInBusiness: { value: '12', placeholder: false },
        propertiesSoldOrLet: { value: '80', placeholder: true },
      },
      offices: {
        ...emptyConfig.offices,
        lusaka: { address: 'Configured address', openingHours: null },
      },
    })).toEqual([
      { value: '12', label: 'Years in business' },
      { value: '1', label: 'Office address configured' },
    ]);
  });
});
