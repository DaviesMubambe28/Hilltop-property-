export const SIGNING_CONTEXT =
  'hilltop:process-viewing-notifications:v1:';

export const APPROVED_ADMINISTRATOR =
  'admin@hilltopproperties.co.zm';

const MAX_SIGNATURE_AGE_SECONDS = 120;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PROVIDER_ID_PATTERN =
  /^[A-Za-z0-9_-]{1,128}$/;

const EMAIL_PATTERN =
  /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export type ViewingNotification = {
  id: string;
  recipient_kind: 'customer' | 'agent' | 'admin';
  recipient: string;
  sender: string;
  subject: string;
  payload: string;
  delivery_attempts: number;
  provider_idempotency_key: string;
};

export type DeliveryResult =
  | { outcome: 'accepted'; providerId: string }
  | { outcome: 'retry' | 'failed'; providerId: null };

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value);
}

export async function authorized(
  request: Request,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (secret.length < 32) return false;

  // Only signed scheduler requests are permitted.
  if (request.headers.has('x-worker-secret')) return false;

  const timestamp =
    request.headers.get('x-worker-timestamp');

  const signature =
    request.headers.get('x-worker-signature');

  if (
    !timestamp ||
    !/^[0-9]{10}$/.test(timestamp) ||
    !signature ||
    !/^[0-9a-f]{64}$/.test(signature)
  ) {
    return false;
  }

  const age = nowSeconds - Number(timestamp);

  if (age < -10 || age > MAX_SIGNATURE_AGE_SECONDS) {
    return false;
  }

  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );

  const bytes = Uint8Array.from(
    signature.match(/.{2}/g)!,
    pair => parseInt(pair, 16),
  );

  return crypto.subtle.verify(
    'HMAC',
    key,
    bytes,
    encoder.encode(SIGNING_CONTEXT + timestamp),
  );
}

export function parseClaim(
  value: unknown,
  expectedSender: string,
): ViewingNotification {
  if (!isRecord(value)) {
    throw new Error('Invalid notification claim');
  }

  const {
    id,
    recipient_kind,
    recipient,
    sender,
    subject,
    payload,
    delivery_attempts,
    provider_idempotency_key,
  } = value;

  if (
    typeof id !== 'string' ||
    !UUID_PATTERN.test(id) ||

    (
      recipient_kind !== 'customer' &&
      recipient_kind !== 'agent' &&
      recipient_kind !== 'admin'
    ) ||

    typeof recipient !== 'string' ||
    recipient.length > 254 ||
    !EMAIL_PATTERN.test(recipient) ||

    typeof sender !== 'string' ||
    sender !== expectedSender ||

    typeof subject !== 'string' ||
    !subject.trim() ||
    subject.length > 200 ||
    /[\r\n]/.test(subject) ||

    typeof payload !== 'string' ||
    !payload.trim() ||
    payload.length > 10000 ||

    typeof delivery_attempts !== 'number' ||
    !Number.isInteger(delivery_attempts) ||
    delivery_attempts < 1 ||
    delivery_attempts > 5 ||

    typeof provider_idempotency_key !== 'string' ||
    !provider_idempotency_key.startsWith(
      'hilltop-viewing-',
    ) ||
    !UUID_PATTERN.test(
      provider_idempotency_key.slice(
        'hilltop-viewing-'.length,
      ),
    )
  ) {
    throw new Error('Invalid notification claim');
  }

  if (
    recipient_kind === 'admin' &&
    recipient !== APPROVED_ADMINISTRATOR
  ) {
    throw new Error('Administrator recipient rejected');
  }

  return {
    id,
    recipient_kind,
    recipient,
    sender,
    subject,
    payload,
    delivery_attempts,
    provider_idempotency_key,
  };
}

export function classifyResponse(
  status: number,
  body: unknown,
): DeliveryResult {
  const data = isRecord(body) ? body : {};

  if (status >= 200 && status < 300) {
    if (
      typeof data.id === 'string' &&
      PROVIDER_ID_PATTERN.test(data.id)
    ) {
      return {
        outcome: 'accepted',
        providerId: data.id,
      };
    }

    // Provider may have accepted the email despite
    // returning an incomplete response.
    return { outcome: 'retry', providerId: null };
  }

  if (
    status === 409 &&
    data.name === 'invalid_idempotent_request'
  ) {
    return { outcome: 'failed', providerId: null };
  }

  if (
    status === 408 ||
    status === 409 ||
    status === 425 ||
    status === 429 ||
    status === 401 ||
    status === 403 ||
    status >= 500
  ) {
    return { outcome: 'retry', providerId: null };
  }

  return { outcome: 'failed', providerId: null };
}

export async function sendNotification(
  notification: ViewingNotification,
  resendKey: string,
  transport: typeof fetch = fetch,
): Promise<DeliveryResult> {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    15_000,
  );

  try {
    const response = await transport(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        redirect: 'error',

        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',

          'Idempotency-Key':
            notification.provider_idempotency_key,
        },

        body: JSON.stringify({
          from: notification.sender,
          to: [notification.recipient],
          subject: notification.subject,
          text: notification.payload,
        }),

        signal: controller.signal,
      },
    );

    let body: unknown = null;

    try {
      body = await response.json();
    } catch {
      // Never log raw provider responses.
    }

    return classifyResponse(response.status, body);

  } catch {
    // Network failures and timeouts are ambiguous.
    // Retry using the same provider idempotency key.
    return {
      outcome: 'retry',
      providerId: null,
    };
  } finally {
    clearTimeout(timeout);
  }
}