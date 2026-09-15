import test from 'node:test';
import assert from 'node:assert/strict';
import { AiProviderError, cancelAiRequest, geminiRequest } from '../src/background/aiProviders.js';

test('AI provider retries one transient failure and preserves the successful response', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return calls === 1
      ? new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 })
      : new Response(JSON.stringify({ candidates: [] }), { status: 200 });
  };
  try {
    const result = await geminiRequest({ key: 'test', model: 'model', contents: [] });
    assert.deepEqual(result, { candidates: [] });
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('AI provider does not retry authentication failures', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ error: { message: 'invalid key' } }), { status: 401 });
  };
  try {
    await assert.rejects(
      geminiRequest({ key: 'bad', model: 'model', contents: [] }),
      (error) => error instanceof AiProviderError && error.status === 401 && error.code === 'http_error'
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('cancelling during retry backoff prevents the next provider call', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 });
  };
  try {
    const request = geminiRequest({ key: 'test', model: 'model', contents: [], requestId: 'cancel-backoff' });
    setTimeout(() => cancelAiRequest('cancel-backoff'), 50);
    await assert.rejects(request, (error) => error.code === 'cancelled');
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
