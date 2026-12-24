'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OrbitClient, OrbitApiError, OrbitAuthError } = require('../lib/OrbitClient');
const C = require('../lib/const');

const realFetch = globalThis.fetch;

/** A fetch stub that never settles unless its abort signal fires. */
function hangingFetch(stallBody = false) {
  return (url, options) => new Promise((resolve, reject) => {
    const abort = () => {
      const err = new Error('This operation was aborted');
      err.name = 'AbortError';
      reject(err);
    };
    options.signal.addEventListener('abort', abort);
    if (stallBody) {
      resolve({
        status: 200,
        ok: true,
        text: () => new Promise((_, rej) => options.signal.addEventListener('abort', () => {
          const err = new Error('This operation was aborted');
          err.name = 'AbortError';
          rej(err);
        })),
      });
    }
  });
}

test.afterEach(() => { globalThis.fetch = realFetch; });

test('REST timeout is 20 seconds', () => {
  assert.equal(C.REST_TIMEOUT_MS, 20000);
});

test('login times out with a temporary OrbitApiError, not an auth error', async () => {
  globalThis.fetch = hangingFetch();
  const client = new OrbitClient({ email: 'a@example.com', password: 'x' });
  // Shrink the timeout for the test by overriding the constant used as default.
  const original = C.REST_TIMEOUT_MS;
  C.REST_TIMEOUT_MS = 30;
  try {
    await assert.rejects(client.login(), err => {
      assert.ok(err instanceof OrbitApiError);
      assert.ok(!(err instanceof OrbitAuthError));
      assert.match(err.message, /timed out/);
      return true;
    });
  } finally {
    C.REST_TIMEOUT_MS = original;
  }
  assert.equal(client._loginPromise, null);
});

test('GET times out when the response body stalls', async () => {
  globalThis.fetch = hangingFetch(true);
  const client = new OrbitClient({ email: 'a@example.com', password: 'x', token: 'tok' });
  const original = C.REST_TIMEOUT_MS;
  C.REST_TIMEOUT_MS = 30;
  try {
    await assert.rejects(client.getDevices({ fresh: true }), err => {
      assert.ok(err instanceof OrbitApiError);
      assert.match(err.message, /timed out/);
      return true;
    });
  } finally {
    C.REST_TIMEOUT_MS = original;
  }
});

test('successful responses are parsed and the timer does not abort them', async () => {
  globalThis.fetch = async () => ({
    status: 200,
    ok: true,
    text: async () => JSON.stringify([{ id: 'dev1' }]),
  });
  const client = new OrbitClient({ email: 'a@example.com', password: 'x', token: 'tok' });
  assert.deepEqual(await client.getDevices({ fresh: true }), [{ id: 'dev1' }]);
});

test('network failures still surface as Network error', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  const client = new OrbitClient({ email: 'a@example.com', password: 'x', token: 'tok' });
  await assert.rejects(client.getDevices({ fresh: true }), /Network error: fetch failed/);
});
