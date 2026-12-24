import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOWNLOAD_STALL_MS, DOWNLOAD_STALL_TEXT, downloadBytes } from './downloadBytes';

/** 조각을 손으로 흘려보내는 응답. 진짜 fetch처럼 signal이 취소되면 읽기가 오류로 끝난다 */
function streamFetch(headers: Record<string, string> = {}, status = 200) {
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctl = c) });
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    init?.signal?.addEventListener('abort', () => ctl.error(init.signal?.reason));
    return new Response(body, { status, headers });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, push: (n: number, fill = 1) => ctl.enqueue(new Uint8Array(n).fill(fill)), end: () => ctl.close() };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('downloadBytes', () => {
  it('Content-Length가 있으면 전체 크기와 함께 진행을 알리고 조각을 순서대로 잇는다', async () => {
    const f = streamFetch({ 'content-length': '10' });
    const seen: [number, number | null][] = [];
    const p = downloadBytes('https://x/a.flac', { onProgress: (l, t) => seen.push([l, t]) });
    f.push(4, 1);
    f.push(6, 2);
    f.end();
    expect([...new Uint8Array(await p)]).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
    expect(seen).toEqual([[4, 10], [10, 10]]);
  });

  it('같은 1% 안에서는 다시 알리지 않는다', async () => {
    const f = streamFetch({ 'content-length': '1000' });
    const onProgress = vi.fn();
    const p = downloadBytes('https://x/a.flac', { onProgress });
    for (let i = 0; i < 1000; i += 1) f.push(1);
    f.end();
    await p;
    // 0%부터 100%까지 한 번씩
    expect(onProgress).toHaveBeenCalledTimes(101);
  });

  it.each([
    ['Content-Length가 없으면', {}],
    ['압축 전송이면(크기를 비교할 수 없다)', { 'content-length': '5', 'content-encoding': 'gzip' }],
  ])('%s total이 null이다', async (_name, headers) => {
    const f = streamFetch(headers as Record<string, string>);
    const onProgress = vi.fn();
    const p = downloadBytes('https://x/a.flac', { onProgress });
    f.push(8);
    f.end();
    expect((await p).byteLength).toBe(8);
    expect(onProgress).toHaveBeenCalledWith(8, null);
  });

  it('새 데이터가 15초 없으면 실패하고, 조금씩이라도 오면 오래 걸려도 기다린다', async () => {
    const f = streamFetch({ 'content-length': '100' });
    const p = downloadBytes('https://x/a.flac');
    const failed = expect(p).rejects.toThrow(DOWNLOAD_STALL_TEXT);
    const settled = vi.fn();
    p.catch(settled);
    for (let i = 0; i < 5; i += 1) {
      await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS - 1000);
      f.push(1);
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS);
    await failed;
  });

  it('응답이 아예 오지 않아도 15초 뒤 실패한다', async () => {
    vi.stubGlobal('fetch', (_u: string, init: RequestInit) => new Promise((_, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason))));
    const failed = expect(downloadBytes('https://x/a.flac')).rejects.toThrow(DOWNLOAD_STALL_TEXT);
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS);
    await failed;
  });

  it('도중에 취소하면 AbortError로 끝나고 타이머가 남지 않는다', async () => {
    const f = streamFetch({ 'content-length': '100' });
    const ctrl = new AbortController();
    const p = downloadBytes('https://x/a.flac', { signal: ctrl.signal });
    const failed = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    f.push(10);
    await vi.advanceTimersByTimeAsync(0);
    ctrl.abort();
    await failed;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('이미 취소됐으면 요청하지 않는다', async () => {
    const f = streamFetch();
    await expect(downloadBytes('https://x/a.flac', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.fetchMock).not.toHaveBeenCalled();
  });

  it('HTTP 오류면 상태 코드를 알린다', async () => {
    streamFetch({}, 403);
    await expect(downloadBytes('https://x/a.flac')).rejects.toThrow('403');
  });
});
