import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadFileDirectToGoogleDrive, UploadRejectedError } from '../../frontend/src/api/directUpload.js';

type Reply = { status: number; range?: string } | 'offline' | 'silent';

// Simulates Google's resumable endpoint; `script` overrides the reply to the next requests
let received: number;
let total: number;
let script: Array<Reply | null>;
let requests: string[];

class FakeXhr {
  upload: { onprogress?: unknown } = {};
  status = 0;
  responseText = '';
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  private headers: Record<string, string> = {};
  private range: string | null = null;
  open() {}
  abort() {
    this.onabort?.();
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  getResponseHeader() {
    return this.range;
  }
  send(chunk: Blob | null) {
    const contentRange = this.headers['Content-Range'] ?? 'whole';
    requests.push(contentRange);
    queueMicrotask(() => {
      const forced = script.shift();
      if (forced === 'silent') return;
      if (forced === 'offline') return this.onerror?.();
      if (forced) {
        this.status = forced.status;
        return this.onload?.();
      }
      const start = Number(contentRange.match(/bytes (\d+)-/)?.[1] ?? 0);
      if (chunk) {
        expect(start).toBe(received);
        received += chunk.size;
      }
      this.status = received >= total ? 200 : 308;
      this.responseText = JSON.stringify({ id: 'drive-id' });
      this.range = received > 0 ? `bytes=0-${received - 1}` : null;
      this.onload?.();
    });
  }
}

const upload = (size: number, extra: { resume?: boolean; signal?: AbortSignal } = {}) => {
  total = size;
  return uploadFileDirectToGoogleDrive({
    file: new File([new Uint8Array(size)], 'f.bin'),
    sessionUri: 'https://upload.test',
    chunkSize: 10,
    signal: new AbortController().signal,
    onProgress: () => {},
    ...extra,
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  received = 0;
  script = [];
  requests = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('direct upload', () => {
  it.each([0, 5, 10])('sends a %i byte file in one request', async (size) => {
    await expect(upload(size)).resolves.toMatchObject({ id: 'drive-id' });
    expect(requests).toEqual(['whole']);
  });

  it.each<Reply>(['offline', 'silent', { status: 503 }, { status: 429 }])('continues after %j mid-file', async (reply) => {
    script = [null, reply];
    const result = upload(25);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toMatchObject({ id: 'drive-id' });
    expect(requests).toEqual(['bytes 0-9/25', 'bytes 10-19/25', 'bytes */25', 'bytes 10-19/25', 'bytes 20-24/25']);
  });

  it('resumes from what Google already has', async () => {
    received = 20;
    await upload(25, { resume: true });
    expect(requests).toEqual(['bytes */25', 'bytes 20-24/25']);
  });

  it('finishes without resending when Google already has the whole file', async () => {
    received = 5;
    await upload(5, { resume: true });
    expect(requests).toEqual(['bytes */5']);
  });

  it('gives up after repeated failures', async () => {
    script = Array(20).fill('offline');
    const result = expect(upload(25)).rejects.toThrow('Browser could not upload');
    await vi.runAllTimersAsync();
    await result;
    expect(requests).toHaveLength(6);
  });

  it('does not retry a session Google rejected', async () => {
    script = [{ status: 404 }];
    await expect(upload(25)).rejects.toBeInstanceOf(UploadRejectedError);
    expect(requests).toHaveLength(1);
  });

  it('can be canceled while waiting to retry', async () => {
    script = ['offline'];
    const controller = new AbortController();
    const result = expect(upload(25, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(100);
    controller.abort();
    await result;
    expect(requests).toHaveLength(1);
  });
});
