export interface PlaceholderValue {
  value: string | null;
  placeholder: boolean;
  reviewNote?: string;
}

export const siteConfig = {
  business: {
    yearsInBusiness: { value: null, placeholder: true } satisfies PlaceholderValue,
    propertiesSoldOrLet: { value: null, placeholder: true } satisfies PlaceholderValue,
    professionalLicence: { value: null, placeholder: true } satisfies PlaceholderValue,
  },
  offices: {
    lusaka: { address: null, openingHours: null },
    livingstone: { address: null, openingHours: null },
  },
  testimonials: [] as Array<{
    name: string;
    area: string;
    quote: string;
    photo?: string;
  }>,
  whatsapp: {
    number: null as string | null,
  },
  currency: {
    exchangeRateZmwPerUsd: null as number | null,
    rateLastUpdated: null as string | null,
    rateSource: null as string | null,
    rateMaxAgeHours: 24,
  },
};
