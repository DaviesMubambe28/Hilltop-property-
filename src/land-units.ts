export function landAreaSqm(value: number, unit: string): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  switch (unit.trim().toLowerCase()) {
    case 'sqm':
    case 'm²':
      return value;
    case 'hectares':
    case 'ha':
      return value * 10000;
    case 'acres':
    case 'acre':
      return value * 4046.8564224;
    default:
      return null;
  }
}
