import {
  authorized,
  classifyResponse,
  parseClaim,
  sendNotification,
  SIGNING_CONTEXT,
} from './delivery.ts';

function assert(
  condition: unknown,
  message = 'Assertion failed',
): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const sender =
  'Hilltop Properties <website@notifications.hilltopproperties.co.zm>';

const fixture = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  recipient_kind: 'customer',
  recipient: 'customer@example.com',
  sender,
  subject: 'Property viewing confirmed',
  payload: 'Diagnostic email only',
  delivery_attempts: 1,

  provider_idempotency_key:
    'hilltop-viewing-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
};

const secret = 'local-test-secret-not-for-production-123';

const now = 1800000000;

async function signedRequest(
  timestamp: number,
  context = SIGNING_CONTEXT,
): Promise<Request> {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(context + timestamp),
  );

  const hex = Array.from(
    new Uint8Array(signature),
    byte => byte.toString(16).padStart(2, '0'),
  ).join('');

  return new Request('https://example.com/worker', {
    method: 'POST',

    headers: {
      'x-worker-timestamp': String(timestamp),
      'x-worker-signature': hex,
    },
  });
}

Deno.test('accepts a valid scheduler signature', async () => {
  assert(await authorized(
    await signedRequest(now),
    secret,
    now,
  ));
});

Deno.test('rejects missing authentication', async () => {
  assert(!(await authorized(
    new Request('https://example.com'),
    secret,
    now,
  )));
});

Deno.test('rejects an expired signature', async () => {
  assert(!(await authorized(
    await signedRequest(now - 121),
    secret,
    now,
  )));
});

Deno.test('rejects a future signature', async () => {
  assert(!(await authorized(
    await signedRequest(now + 11),
    secret,
    now,
  )));
});

Deno.test('rejects a different worker signature', async () => {
  assert(!(await authorized(
    await signedRequest(
      now,
      'hilltop:process-enquiry-notifications:v1:',
    ),
    secret,
    now,
  )));
});

Deno.test('rejects direct secret authentication', async () => {
  const request = new Request(
    'https://example.com/worker',
    {
      headers: {
        'x-worker-secret': secret,
      },
    },
  );

  assert(!(await authorized(request, secret, now)));
});

Deno.test('rejects incorrect signing secret', async () => {
  assert(!(await authorized(
    await signedRequest(now),
    secret + 'wrong',
    now,
  )));
});

Deno.test('accepts valid customer claim', () => {
  const notification = parseClaim(fixture, sender);

  assert(notification.recipient === fixture.recipient);
});

Deno.test('rejects unapproved administrator recipient', () => {
  let rejected = false;

  try {
    parseClaim({
      ...fixture,
      recipient_kind: 'admin',
    }, sender);
  } catch {
    rejected = true;
  }

  assert(rejected);
});

Deno.test('rejects changed sender', () => {
  let rejected = false;

  try {
    parseClaim(fixture, 'different@example.com');
  } catch {
    rejected = true;
  }

  assert(rejected);
});

Deno.test('rejects multiple recipient addresses', () => {
  let rejected = false;

  try {
    parseClaim({
      ...fixture,
      recipient: 'first@example.com,second@example.com',
    }, sender);
  } catch {
    rejected = true;
  }

  assert(rejected);
});

Deno.test('records valid provider response ID', () => {
  const result = classifyResponse(
    200,
    { id: 'provider-message-id' },
  );

  assert(result.outcome === 'accepted');
  assert(result.providerId === 'provider-message-id');
});

Deno.test('retries incomplete provider success response', () => {
  assert(
    classifyResponse(200, {}).outcome === 'retry',
  );
});

Deno.test('retries rate limiting', () => {
  assert(
    classifyResponse(429, {}).outcome === 'retry',
  );
});

Deno.test('retries temporary provider failure', () => {
  assert(
    classifyResponse(503, {}).outcome === 'retry',
  );
});

Deno.test('retries concurrent idempotent requests', () => {
  assert(
    classifyResponse(409, {
      name: 'concurrent_idempotent_requests',
    }).outcome === 'retry',
  );
});

Deno.test('rejects conflicting idempotent payload', () => {
  assert(
    classifyResponse(409, {
      name: 'invalid_idempotent_request',
    }).outcome === 'failed',
  );
});

Deno.test('rejects permanent validation failure', () => {
  assert(
    classifyResponse(422, {}).outcome === 'failed',
  );
});

Deno.test('preserves exact email payload across retries', async () => {
  const notification = parseClaim(fixture, sender);

  const bodies: string[] = [];
  const keys: string[] = [];

  const mock: typeof fetch = async (_input, init) => {
    bodies.push(String(init?.body));

    keys.push(
      new Headers(init?.headers)
        .get('Idempotency-Key') ?? '',
    );

    return new Response(
      JSON.stringify({ id: 'mock-provider-id' }),
      { status: 200 },
    );
  };

  await sendNotification(
    notification,
    'fake-api-key',
    mock,
  );

  await sendNotification(
    {
      ...notification,
      delivery_attempts: 2,
    },
    'fake-api-key',
    mock,
  );

  assert(bodies.length === 2);
  assert(bodies[0] === bodies[1]);
  assert(keys[0] === keys[1]);

  assert(
    keys[0] === fixture.provider_idempotency_key,
  );
});

Deno.test('network failure requests an idempotent retry', async () => {
  const mock: typeof fetch = () => {
    return Promise.reject(new Error('Mock network failure'));
  };

  const result = await sendNotification(
    parseClaim(fixture, sender),
    'fake-api-key',
    mock,
  );

  assert(result.outcome === 'retry');
});