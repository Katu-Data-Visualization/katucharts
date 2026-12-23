import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@noble/curves/ed25519.js', () => ({ ed25519: { verify: () => true } }));

const keyFor = (kid: string) => `${btoa(JSON.stringify({ customer: 'Test', kid }))}.00`;

type Reply = { status?: number; body?: string; delay?: number };

let replies: Reply[];
let manager: typeof import('../src/license/LicenseManager')['LicenseManager'];

const wait = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

async function recheck(): Promise<void> {
  manager.configure({ verifyUrl: 'https://verify.test' });
  await wait();
}

beforeEach(async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  replies = [];
  vi.stubGlobal('fetch', async () => {
    const { status = 200, body = '', delay = 0 } = replies.shift()!;
    if (delay) await wait(delay);
    return new Response(body, { status });
  });
  vi.resetModules();
  ({ LicenseManager: manager } = await import('../src/license/LicenseManager'));
  manager.configure({ verifyUrl: 'https://verify.test', recheckIntervalMs: 0 });
});

afterEach(() => vi.unstubAllGlobals());

describe('online license check', () => {
  const VALID = { body: '{"valid":true}' };

  it.each<[string, Reply]>([
    ['403 page', { status: 403, body: '<html>' }],
    ['404 without a body', { status: 404 }],
    ['404 JSON without a verdict', { status: 404, body: '{"detail":"Not Found"}' }],
    ['408', { status: 408 }],
    ['429 with a JSON body', { status: 429, body: '{"valid":false}' }],
    ['500 with a JSON body', { status: 500, body: '{"valid":false}' }],
    ['200 HTML page', { body: '<html>' }],
    ['200 JSON without a verdict', { body: '{}' }],
    ['200 JSON null', { body: 'null' }],
  ])('keeps a confirmed key after a %s', async (_name, reply) => {
    replies = [VALID, reply];
    manager.setKey(keyFor('k1'));
    await wait();
    await recheck();
    expect(replies).toHaveLength(0);
    expect(manager.isLicensed()).toBe(true);
  });

  it.each([200, 400, 403])('applies an explicit negative verdict sent with status %i', async (status) => {
    replies = [VALID, { status, body: '{"valid":false}' }];
    manager.setKey(keyFor('k1'));
    await wait();
    await recheck();
    expect(manager.isLicensed()).toBe(false);
  });

  it.each<[string, Reply]>([
    ['404', { status: 404 }],
    ['503', { status: 503 }],
    ['HTML page', { body: '<html>' }],
  ])('keeps a rejected key rejected after a %s, until it is confirmed again', async (_name, reply) => {
    replies = [VALID, { body: '{"valid":false}' }, reply, reply, VALID];
    manager.setKey(keyFor('k1'));
    await wait();
    await recheck();
    await recheck();
    expect(manager.isLicensed()).toBe(false);

    manager.setKey(keyFor('k1'));
    await wait();
    expect(manager.isLicensed()).toBe(false);

    await recheck();
    expect(replies).toHaveLength(0);
    expect(manager.isLicensed()).toBe(true);
  });

  it('ignores a late reply for a key that was replaced', async () => {
    replies = [{ body: '{"valid":false}', delay: 30 }, VALID];
    manager.setKey(keyFor('k1'));
    manager.setKey(keyFor('k2'));
    await wait(60);
    expect(manager.isLicensed()).toBe(true);
    expect(JSON.parse(localStorage.getItem('katucharts_license')!)).toMatchObject({ kid: 'k2', lastResult: 'valid' });
  });

  it('keeps the current check pending when an older one ends', async () => {
    manager.configure({ mode: 'strict' });
    replies = [{ body: '{"valid":false}', delay: 20 }, { ...VALID, delay: 60 }];
    manager.setKey(keyFor('k1'));
    manager.setKey(keyFor('k2'));
    await wait(40);
    expect(manager.isLicensed()).toBe(true);
    await wait(60);
    expect(manager.isLicensed()).toBe(true);
  });
});
