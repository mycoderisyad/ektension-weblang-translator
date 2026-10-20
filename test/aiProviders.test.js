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

test('a timeout is reported as a timeout and is not retried', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (_url, init) => {
    calls++;
    return new Promise((_resolve, reject) => {
      // Real fetch rejects with the abort reason itself, not an AbortError.
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    });
  };
  try {
    await assert.rejects(
      geminiRequest({ key: 'test', model: 'model', contents: [], timeout: 30 }),
      (error) => error instanceof AiProviderError && error.code === 'timeout'
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a cancel that arrives before the request starts still stops it', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}'); };
  try {
    assert.equal(cancelAiRequest('early-cancel'), true);
    await assert.rejects(
      geminiRequest({ key: 'test', model: 'model', contents: [], requestId: 'early-cancel' }),
      (error) => error.code === 'cancelled'
    );
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('an error body sent with HTTP 200 surfaces the provider message', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Model is overloaded', code: 400 } }), { status: 200 });
  try {
    await assert.rejects(
      geminiRequest({ key: 'test', model: 'model', contents: [] }),
      (error) => error.message === 'Model is overloaded' && error.retryable === false
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chat bodies follow current OpenAI and OpenRouter parameter support', async () => {
  const { buildChatBody } = await import('../src/background/aiProviders.js');
  const luna = buildChatBody('openai', 'gpt-6-luna', 'hi', { json: true });
  assert.equal(luna.temperature, undefined);
  assert.equal(luna.max_tokens, undefined);
  assert.equal(luna.max_completion_tokens, 16000);
  assert.equal(luna.reasoning_effort, 'low');
  assert.deepEqual(luna.response_format, { type: 'json_object' });

  const routed = buildChatBody('openrouter', 'anthropic/claude-haiku-5.5', 'hi');
  assert.equal(routed.temperature, undefined);
  assert.equal(routed.max_tokens, 4096);
  assert.equal(routed.reasoning_effort, undefined);
});

test('a parameter rejected with HTTP 400 is dropped and the request sent once more', async () => {
  const originalFetch = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    if (bodies.length === 1) {
      return new Response(JSON.stringify({ error: { message: "Unsupported parameter: 'reasoning_effort' is not supported with this model." } }), { status: 400 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { status: 200 });
  };
  try {
    const { resolveProvider } = await import('../src/background/aiProviders.js');
    const generate = resolveProvider({ aiProvider: 'openai', openaiKey: 'k', openaiModel: 'o9-custom' });
    assert.equal(await generate('hello'), 'ok');
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].reasoning_effort, 'low');
    assert.equal('reasoning_effort' in bodies[1], false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
