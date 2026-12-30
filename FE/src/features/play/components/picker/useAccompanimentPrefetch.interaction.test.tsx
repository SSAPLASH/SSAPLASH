// @vitest-environment happy-dom
// 고른 곡 반주 미리 받기: 700ms 대기, 취소, 형식·네트워크·숨김 조건
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSongAccompaniment } from '@/api/song/songs';
import { loadAccompanimentBytes } from '@/audio/accompanimentDownload';
import { PREFETCH_ACCOMPANIMENT_MS } from '@/config/prefetch';
import { useAccompanimentPrefetch } from './useAccompanimentPrefetch';

vi.mock('@/api/song/songs', () => ({ getSongAccompaniment: vi.fn() }));
vi.mock('@/audio/accompanimentDownload', () => ({ loadAccompanimentBytes: vi.fn() }));

const setConnection = (c: object | undefined) => Object.defineProperty(navigator, 'connection', { value: c, configurable: true });
const urlOf = (id: number, ext = 'ogg') => `https://x/${id}.${ext}?sig=1`;
const mount = (id: number | null) => renderHook(({ songId }) => useAccompanimentPrefetch(songId), { initialProps: { songId: id } });
const wait = (ms = PREFETCH_ACCOMPANIMENT_MS) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(getSongAccompaniment).mockReset().mockImplementation(async (id) => ({ url: urlOf(id), expiresAt: null }));
  vi.mocked(loadAccompanimentBytes).mockReset().mockResolvedValue(new ArrayBuffer(8));
});
afterEach(() => {
  cleanup();
  setConnection(undefined);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('useAccompanimentPrefetch', () => {
  it('700ms 머문 곡만 받는다', async () => {
    const { rerender } = mount(1);
    await wait(PREFETCH_ACCOMPANIMENT_MS - 1);
    rerender({ songId: 2 });
    await wait();
    expect(vi.mocked(getSongAccompaniment).mock.calls.map((c) => c[0])).toEqual([2]);
    expect(vi.mocked(loadAccompanimentBytes).mock.calls.map((c) => c[0])).toEqual([urlOf(2)]);
  });

  it('다른 곡으로 바꾸거나 떠나면 받던 것을 취소한다', async () => {
    const { rerender, unmount } = mount(1);
    await wait();
    const first = vi.mocked(loadAccompanimentBytes).mock.calls[0][1]?.signal;
    expect(first?.aborted).toBe(false);
    rerender({ songId: 2 });
    expect(first?.aborted).toBe(true);
    await wait();
    unmount();
    expect(vi.mocked(loadAccompanimentBytes).mock.calls[1][1]?.signal?.aborted).toBe(true);
  });

  it('FLAC이거나 반주가 없으면 파일을 받지 않는다', async () => {
    vi.mocked(getSongAccompaniment).mockResolvedValueOnce({ url: urlOf(1, 'flac'), expiresAt: null }).mockResolvedValueOnce({ url: null, expiresAt: null });
    const { rerender } = mount(1);
    await wait();
    rerender({ songId: 2 });
    await wait();
    expect(getSongAccompaniment).toHaveBeenCalledTimes(2);
    expect(loadAccompanimentBytes).not.toHaveBeenCalled();
  });

  it('데이터 절약·2G·숨긴 탭·곡 없음이면 주소도 묻지 않는다', async () => {
    for (const c of [{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }]) {
      setConnection(c);
      const { unmount } = mount(1);
      await wait();
      unmount();
    }
    setConnection(undefined);
    mount(null);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    mount(1);
    await wait();
    expect(getSongAccompaniment).not.toHaveBeenCalled();
  });

  it('실패해도 조용히 넘어간다', async () => {
    vi.mocked(getSongAccompaniment).mockRejectedValueOnce(new Error('503'));
    mount(1);
    await wait();
    expect(loadAccompanimentBytes).not.toHaveBeenCalled();
  });
});
