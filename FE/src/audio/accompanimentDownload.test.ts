import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accompanimentCache } from './accompanimentCache';
import { loadAccompanimentBytes } from './accompanimentDownload';
import { downloadBytes, type DownloadOptions } from './downloadBytes';

vi.mock('./downloadBytes', () => ({ downloadBytes: vi.fn() }));

const URL_A = 'https://x/a.ogg?sig=1';
let calls: { opts: DownloadOptions; resolve: (d: ArrayBuffer) => void; reject: (e: unknown) => void }[] = [];

beforeEach(() => {
  accompanimentCache.clear();
  calls = [];
  vi.mocked(downloadBytes)
    .mockReset()
    .mockImplementation(
      (_url, opts = {}) =>
        new Promise((resolve, reject) => {
          calls.push({ opts, resolve, reject });
          opts.signal?.addEventListener('abort', () => reject(opts.signal?.reason));
        }),
    );
});

describe('loadAccompanimentBytes', () => {
  it('받는 중인 파일에 합류하고, 그때까지의 진행을 바로 알린다', async () => {
    const first = loadAccompanimentBytes(URL_A);
    calls[0].opts.onProgress?.(40, 100);
    const seen: unknown[] = [];
    const second = loadAccompanimentBytes('https://x/a.ogg?sig=2', { onProgress: (l, t) => seen.push([l, t]) });
    calls[0].opts.onProgress?.(50, 100);
    const data = new ArrayBuffer(8);
    calls[0].resolve(data);

    expect(await first).toBe(data);
    expect(await second).toBe(data);
    expect(seen).toEqual([[40, 100], [50, 100]]);
    expect(await loadAccompanimentBytes(URL_A)).toBe(data);
    expect(downloadBytes).toHaveBeenCalledTimes(1);
  });

  it('한쪽이 취소해도 기다리는 쪽이 있으면 계속 받는다', async () => {
    const ctrl = new AbortController();
    const prefetch = loadAccompanimentBytes(URL_A, { signal: ctrl.signal });
    const player = loadAccompanimentBytes(URL_A);
    ctrl.abort();
    await expect(prefetch).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls[0].opts.signal?.aborted).toBe(false);
    calls[0].resolve(new ArrayBuffer(8));
    expect((await player).byteLength).toBe(8);
  });

  it('모두 취소하면 멈추고, 바로 다시 원하면 새로 받는다', async () => {
    const ctrl = new AbortController();
    const p = loadAccompanimentBytes(URL_A, { signal: ctrl.signal });
    ctrl.abort();
    const again = loadAccompanimentBytes(URL_A);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls[0].opts.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(2);
    calls[1].resolve(new ArrayBuffer(8));
    expect((await again).byteLength).toBe(8);
  });

  it('실패는 기다리던 쪽에 알리고 남기지 않는다', async () => {
    const p = loadAccompanimentBytes(URL_A);
    calls[0].reject(new Error('403'));
    await expect(p).rejects.toThrow('403');
    void loadAccompanimentBytes(URL_A).catch(() => {});
    expect(calls).toHaveLength(2);
  });
});
