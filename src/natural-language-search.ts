export interface ParsedSearchChip {
  key: 'listing' | 'propertyType' | 'city' | 'neighbourhood' | 'bedrooms' | 'maxPrice' | 'currency' | 'landSize' | 'amenity' | 'furnished';
  label: string;
  value: string;
}

export interface NaturalSearchParse {
  chips: ParsedSearchChip[];
  clarifyingQuestion: string | null;
  droppedConstraints: string[];
}

const areaNames = ['kabulonga', 'woodlands', 'roma', 'chamba valley'];

export function parseNaturalSearch(prompt: string): NaturalSearchParse {
  const text = prompt.trim().toLowerCase();
  const chips: ParsedSearchChip[] = [];
  const droppedConstraints: string[] = [];

  if (/\b(to rent|for rent|rent)\b/.test(text)) chips.push({ key: 'listing', label: 'Listing', value: 'rent' });
  else if (/\b(for sale|to buy|buy)\b/.test(text)) chips.push({ key: 'listing', label: 'Listing', value: 'sale' });

  if (/\b(house|homes)\b/.test(text)) chips.push({ key: 'propertyType', label: 'Type', value: 'house' });
  else if (/\b(flat|apartment)\b/.test(text)) chips.push({ key: 'propertyType', label: 'Type', value: 'apartment' });
  else if (/\b(plot|land)\b/.test(text)) chips.push({ key: 'propertyType', label: 'Type', value: 'plot' });
  else if (/\bfarm\b/.test(text)) chips.push({ key: 'propertyType', label: 'Type', value: 'farm' });

  const bedrooms = text.match(/\b([0-9]+)\s*[- ]?(?:bed|bedroom|bedrooms)\b/);
  if (bedrooms) chips.push({ key: 'bedrooms', label: 'Bedrooms', value: bedrooms[1] });

  const price = text.match(/\b(?:under|below)\s*(?:k|us\$|\$)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)(k|m|million)?\b/i);
  if (price) {
    let amount = Number(price[1].replace(/,/g, ''));
    const suffix = price[2]?.toLowerCase();
    if (suffix === 'm' || suffix === 'million') amount *= 1_000_000;
    else if (suffix === 'k') amount *= 1_000;
    chips.push({ key: 'maxPrice', label: 'Maximum price', value: String(amount) });
  }
  if (/\busd\b|\bus\$\b/.test(text)) chips.push({ key: 'currency', label: 'Currency', value: 'USD' });

  const area = areaNames.find(name => text.includes(name));
  if (area) chips.push({ key: 'neighbourhood', label: 'Area', value: area });
  else if (/\blusaka\b/.test(text)) chips.push({ key: 'city', label: 'City', value: 'lusaka' });
  else if (/\blivingstone\b/.test(text)) chips.push({ key: 'city', label: 'City', value: 'livingstone' });

  const hectares = text.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:hectares?|ha)\b/);
  if (hectares) chips.push({ key: 'landSize', label: 'Land size', value: `${hectares[1]} ha` });

  if (/\bborehole\b/.test(text)) chips.push({ key: 'amenity', label: 'Amenity', value: 'borehole' });
  if (/\bsolar\b/.test(text)) chips.push({ key: 'amenity', label: 'Amenity', value: 'solar' });
  if (/\bfurnished\b/.test(text)) chips.push({ key: 'furnished', label: 'Furnished', value: 'furnished' });
  if (/\btitle deed/i.test(text)) chips.push({ key: 'amenity', label: 'Title', value: 'title-deeds' });

  const understood = new Set(chips.map(chip => chip.key));
  if (!understood.has('listing') && /\b(?:sale|rent|buy|lease)\b/.test(text) === false) droppedConstraints.push('listing purpose');
  if (!understood.has('propertyType')) droppedConstraints.push('property type');
  if (chips.length === 0) return {
    chips,
    clarifyingQuestion: 'Which property type and location would you like to search?',
    droppedConstraints: ['all constraints'],
  };

  return {
    chips,
    clarifyingQuestion: !understood.has('city') && !understood.has('neighbourhood') && /\bnear|in\b/.test(text)
      ? 'Which city or neighbourhood should I use?'
      : null,
    droppedConstraints,
  };
}
