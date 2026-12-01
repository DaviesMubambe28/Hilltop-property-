import {describe,it,expect,vi} from 'vitest';
import {oncePerSessionEvent, analyticsPage, safeAnalyticsParameters} from '../src/integrations/analytics';

describe('analytics conversion guard',()=>{
  it('sends a named event once',()=>{
    const send=vi.fn();
    expect(oncePerSessionEvent('enquiry:id',send)).toBe(true);
    expect(oncePerSessionEvent('enquiry:id',send)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('analytics privacy', () => {
  it('strips query and fragment from public pages', () => {
    expect(analyticsPage(new URL('https://example.com/properties.html?q=private%40example.com#name'))).toBe('https://example.com/properties.html');
  });
  it('does not collect arbitrary listing paths or preview data', () => {
    expect(analyticsPage(new URL('https://example.com/property/example?slug=private'))).toBe('https://example.com/property/');
    expect(analyticsPage(new URL('https://example.com/property/example?preview=demo'))).toBeNull();
    expect(analyticsPage(new URL('https://example.com/reset-password.html#token'))).toBeNull();
  });
  it('limits conversion parameters to known categories', () => {
    expect(safeAnalyticsParameters('generate_lead', 'valuation')).toEqual({ source: 'valuation' });
    expect(safeAnalyticsParameters('generate_lead', 'private@example.com' as never)).toEqual({});
    expect(safeAnalyticsParameters('phone_clicked', 'property')).toEqual({});
  });
});
