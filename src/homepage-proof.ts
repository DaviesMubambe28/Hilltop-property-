import type { PlaceholderValue } from './site-config';

type OfficeConfig = { address: string | null; openingHours: string | null };
export interface TrustProofConfig {
  business: {
    yearsInBusiness: PlaceholderValue;
    propertiesSoldOrLet: PlaceholderValue;
    professionalLicence: PlaceholderValue;
  };
  offices: Record<string, OfficeConfig>;
}

function configuredValue(item: PlaceholderValue): string | null {
  return !item.placeholder && item.value?.trim() ? item.value.trim() : null;
}

export function configuredProofItems(config: TrustProofConfig): Array<{ value: string; label: string }> {
  const items: Array<{ value: string; label: string }> = [];
  const years = configuredValue(config.business.yearsInBusiness);
  const transactions = configuredValue(config.business.propertiesSoldOrLet);
  const licence = configuredValue(config.business.professionalLicence);
  const offices = Object.values(config.offices)
    .filter(office => Boolean(office.address?.trim()));

  if (years) items.push({ value: years, label: 'Years in business' });
  if (transactions) items.push({ value: transactions, label: 'Properties sold or let' });
  if (licence) items.push({ value: licence, label: 'Professional licence' });
  if (offices.length) items.push({
    value: String(offices.length),
    label: offices.length === 1 ? 'Office address configured' : 'Office addresses configured',
  });
  return items;
}
