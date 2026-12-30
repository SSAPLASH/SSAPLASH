// 고른 곡의 반주를 미리 받는다. 잠시 머문 곡만 받고, 다른 곡으로 바꾸거나 화면을 떠나면 취소한다.
// 받은 파일은 audio/accompanimentCache에 남고, 받는 중에 ▶ 플레이를 누르면 재생기가 이어서 쓴다.
import { useEffect } from 'react';
import { getSongAccompaniment } from '@/api/song/songs';
import { accompanimentKey } from '@/audio/accompanimentCache';
import { loadAccompanimentBytes } from '@/audio/accompanimentDownload';
import { networkAllowsPrefetch, PREFETCH_ACCOMPANIMENT_MS } from '@/config/prefetch';

/** songId가 null이면 받지 않는다. 실패는 알리지 않는다(시작할 때 다시 받는다) */
export function useAccompanimentPrefetch(songId: number | null): void {
  useEffect(() => {
    if (songId === null) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      if (document.visibilityState === 'hidden' || !networkAllowsPrefetch()) return;
      void (async () => {
        const { url } = await getSongAccompaniment(songId, ctrl.signal);
        // 압축 반주만 받는다. FLAC은 곡당 30MB라 둘러보기만 해도 데이터가 크게 든다
        if (url && accompanimentKey(url).endsWith('.ogg')) await loadAccompanimentBytes(url, { signal: ctrl.signal });
      })().catch(() => {});
    }, PREFETCH_ACCOMPANIMENT_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [songId]);
}
