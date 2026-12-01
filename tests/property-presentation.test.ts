import { describe, expect, it } from 'vitest';
import { propertyFacts, propertyPrice, renderPropertyCard } from '../src/property-presentation';
import { demoProperty } from '../src/demo-property';

describe('category-aware property presentation', () => {
  it('never presents bedrooms or washrooms as land specifications', () => {
    const facts = propertyFacts({ ...demoProperty, property_type: { slug: 'plot', name: 'Plot' }, land_size: 0, bedrooms: 0 });
    expect(facts).toContainEqual({ label: 'Land area', value: '0 m²' });
    expect(facts.some(fact => /bed|bath|washroom/i.test(fact.label))).toBe(false);
  });
  it('separates commercial floor area from residential room counts', () => {
    const facts = propertyFacts({ ...demoProperty, property_type: { slug: 'office', name: 'Office' } });
    expect(facts).toContainEqual({ label: 'Floor area', value: '310 m²' });
    expect(facts.some(fact => fact.label === 'Bedrooms')).toBe(false);
  });
  it('distinguishes missing data from a supplied zero', () => {
    expect(propertyFacts({ ...demoProperty, bedrooms: null })).toContainEqual({ label: 'Bedrooms', value: 'Not provided' });
    expect(propertyFacts({ ...demoProperty, bedrooms: 0 })).toContainEqual({ label: 'Bedrooms', value: '0' });
  });
  it('includes the period in rent and preserves price on enquiry', () => {
    expect(propertyPrice({ ...demoProperty, price_period: 'month' })).toContain('/ month');
    expect(propertyPrice({ ...demoProperty, price: null })).toBe('Price on enquiry');
  });
});

it('labels kwacha and US dollars explicitly and preserves fractional prices', () => {
  expect(propertyPrice({ ...demoProperty, currency: 'ZMW', price: 6500.5 })).toBe('K6,500.5');
  expect(propertyPrice({ ...demoProperty, currency: 'USD', price: 1500000 })).toBe('US$1,500,000');
});


it('renders reference card with actual agent, price and existing actions', () => {
  const card = renderPropertyCard(demoProperty, false, true);
  expect(card).toContain('hp-reference-card');
  expect(card).toContain('Demo Advisor — Lusaka');
  expect(card).toContain('K4,850,000');
  expect(card).toContain('data-save=');
  expect(card).toContain('data-compare=');
  expect(card).toContain('Featured');
});

it('does not invent agents, portraits or a featured label for incomplete listings', () => {
  const card = renderPropertyCard({ ...demoProperty, agent: null, is_featured: false, price: null, images: [] });
  expect(card).toContain('Hilltop Properties');
  expect(card).toContain('Price on enquiry');
  expect(card).not.toContain('hp-reference-avatar');
  expect(card).not.toContain('hp-reference-featured');
  expect(card).toContain('Not yet available');
});

it('escapes agent names before inserting them in property cards', () => {
  const card = renderPropertyCard({ ...demoProperty, agent: { name: '<script>alert(1)</script>', phone: null, email: null } });
  expect(card).not.toContain('<script>');
  expect(card).toContain('&lt;script&gt;');
});
