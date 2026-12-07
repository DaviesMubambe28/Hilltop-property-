import { describe, expect, it } from 'vitest';
import { createPropertyEnquiry, propertyEnquiryMessage } from '../src/property-enquiry';

describe('property price enquiries', () => {
  it('prefills a request-price message with the listing reference', () => {
    expect(propertyEnquiryMessage('Kabulonga home', 'HTP-101', true))
      .toBe('Please send me the price and details for Kabulonga home (Reference HTP-101).');
  });

  it('keeps the enquiry linked to the property listing', () => {
    const enquiry = createPropertyEnquiry('property-id-1', {
      name: 'Jane Banda',
      email: 'jane@example.invalid',
      message: propertyEnquiryMessage('Kabulonga home', 'HTP-101', true),
      consent: true,
      idempotencyKey: 'attempt-1',
    });
    expect(enquiry).toMatchObject({
      type: 'property',
      propertyId: 'property-id-1',
      message: expect.stringContaining('Reference HTP-101'),
    });
  });
});
