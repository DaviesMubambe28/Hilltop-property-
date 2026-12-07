import type { EnquiryInput } from './types';

export interface PropertyEnquiryValues {
  name: string;
  email: string;
  phone?: string;
  message: string;
  consent: boolean;
  idempotencyKey: string;
  website?: string;
}

export function propertyEnquiryMessage(title: string, reference: string, requestPrice = false): string {
  return requestPrice
    ? `Please send me the price and details for ${title} (Reference ${reference}).`
    : `I would like more information about ${title} (Reference ${reference}).`;
}

export function createPropertyEnquiry(propertyId: string, values: PropertyEnquiryValues): EnquiryInput {
  return { type: 'property', propertyId, ...values };
}
