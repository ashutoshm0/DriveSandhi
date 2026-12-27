import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../frontend/src/api/client.js';

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const running = () => reply({ running: true, sync: null });
const offline = () => Promise.reject(new TypeError('Failed to fetch'));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('waiting for a sync', () => {
  it('survives a few failed checks', async () => {
    const replies = [running, offline, offline, offline, offline, running, offline];
    const fetchMock = vi.fn(async () => (replies.shift() ?? (() => reply({ running: false, sync: { filesAdded: 2 }, summary: {} })))());
    vi.stubGlobal('fetch', fetchMock);
    const result = api.storage.sync();
    await vi.runAllTimersAsync();
    expect((await result).sync.filesAdded).toBe(2);
  });

  it('gives up when the server stays unreachable', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => (calls++ === 0 ? running() : offline()));
    const result = expect(api.storage.sync()).rejects.toThrow('Failed to fetch');
    await vi.runAllTimersAsync();
    await result;
    expect(calls).toBe(6);
  });
});
