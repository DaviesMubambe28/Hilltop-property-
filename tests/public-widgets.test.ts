import { describe, expect, it } from 'vitest';
import { whatsappUrl,parseAssistantSearch,searchUrl } from '../src/public-widgets';

describe('WhatsApp links', () => {
  it('uses the configured direct number and encodes the message', () => {
    expect(whatsappUrl('260971011019', 'Hello Hilltop & team')).toBe('https://wa.me/260971011019?text=Hello%20Hilltop%20%26%20team');
  });

  describe('deterministic property assistant',()=>{
    it('extracts rent, location, bedrooms and ZMW budget',()=>{
      expect(parseAssistantSearch('Rent a 3 bedroom in Lusaka under K3000000')).toMatchObject({
        listing:'rent',query:'lusaka',bedrooms:3,maxPrice:3_000_000,currency:'ZMW',
      });
    });
    it('preserves USD for an explicit USD budget',()=>{
      expect(parseAssistantSearch('Investment property under USD 200000')).toMatchObject({
        listing:'investment',maxPrice:200_000,currency:'USD',
      });
    });
    it('builds a canonical URL state',()=>{
      expect(searchUrl('3 bedroom house in Lusaka under K3000000')).toBe('/properties.html?listing=sale&q=lusaka&bedrooms=3&maxPrice=3000000&currency=ZMW');
    });
    it('parses the standard Roma borehole example into editable filters',()=>{
      expect(parseAssistantSearch('3-bedroom house in Roma under K2M with borehole')).toMatchObject({
        listing:'sale',query:'roma',bedrooms:3,maxPrice:2_000_000,currency:'ZMW',amenities:['borehole'],
      });
      expect(searchUrl('3-bedroom house in Roma under K2M with borehole')).toContain('amenities=borehole');
    });
  });
});
