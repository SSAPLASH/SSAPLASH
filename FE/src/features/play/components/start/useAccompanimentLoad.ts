// 고른 채보의 반주를 불러오는 훅. 리듬 게임·악보 연습이 같이 쓴다.
// 채보(LoadedChart)나 URL이 바뀌면 이전 로드는 취소하고, 지금 채보의 결과만 인정한다.
import { useEffect, useState } from 'react';
import type { Accompaniment, LoadProgress } from '@/audio/Accompaniment';
import type { LoadedChart } from '@/store/songStore';

/** 이만큼 걸리면 「반주 없이 시작」을 권한다 */
export const SLOW_LOAD_MS = 10_000;

/** 반주 디코드 결과. loaded가 현재 URL 파라미터의 결과와 같을 때만 유효하다 */
interface AccResult {
  loaded: LoadedChart;
  ok: boolean;
  error?: string;
}

export interface AccompanimentLoad {
  /** 시작해도 되는가: 반주가 없거나(url null) 디코드까지 끝났다 */
  ready: boolean;
  error: string | null;
  /** 받거나 푸는 중이면 그 진행. 아직 시작 전이거나 끝났으면 null */
  progress: LoadProgress | null;
  /** 불러오기가 SLOW_LOAD_MS를 넘겼는데 아직 끝나지 않았다 */
  slow: boolean;
}

export function useAccompanimentLoad(acc: Accompaniment, loaded: LoadedChart | null, url: string | null): AccompanimentLoad {
  const [result, setResult] = useState<AccResult | null>(null);
  const [progress, setProgress] = useState<{ loaded: LoadedChart; value: LoadProgress } | null>(null);

  const [slowFor, setSlowFor] = useState<LoadedChart | null>(null);

  useEffect(() => {
    if (!loaded) return;
    if (!url) {
      acc.unload();
      return;
    }
    const ctrl = new AbortController();
    const onProgress = (value: LoadProgress) => {
      if (!ctrl.signal.aborted) setProgress({ loaded, value });
    };
    acc.load(url, { signal: ctrl.signal, onProgress }).then(
      () => {
        if (!ctrl.signal.aborted) setResult({ loaded, ok: true });
      },
      (e: unknown) => {
        if (ctrl.signal.aborted) return;
        setResult({ loaded, ok: false, error: e instanceof Error ? e.message : '반주를 불러오지 못했습니다.' });
      },
    );
    const slowTimer = setTimeout(() => setSlowFor(loaded), SLOW_LOAD_MS);
    return () => {
      clearTimeout(slowTimer);
      ctrl.abort();
    };
  }, [loaded, url, acc]);

  const current = result && result.loaded === loaded ? result : null;
  return {
    ready: url === null || current?.ok === true,
    error: url !== null && current && !current.ok ? (current.error ?? '반주를 불러오지 못했습니다.') : null,
    progress: url !== null && !current && progress?.loaded === loaded ? progress.value : null,
    slow: url !== null && !current && loaded !== null && slowFor === loaded,
  };
}
