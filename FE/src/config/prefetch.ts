/** hover가 이만큼 머물러야 미리 받는다(U2). 커서가 메뉴를 스쳐 지날 때는 받지 않는다 */
export const PREFETCH_HOVER_MS = 100;

/** 고른 곡에 이만큼 머물면 반주를 미리 받는다. 목록을 빠르게 넘길 때는 받지 않는다 */
export const PREFETCH_ACCOMPANIMENT_MS = 700;

type NetworkInfo = { saveData?: boolean; effectiveType?: string };

/** 데이터 절약·2G 이하에서는 미리 받지 않는다. `connection`이 없는 브라우저(Safari·Firefox)는 허용한다 */
export function networkAllowsPrefetch(): boolean {
  const conn = typeof navigator !== 'undefined' ? (navigator as Navigator & { connection?: NetworkInfo }).connection : undefined;
  return !conn?.saveData && conn?.effectiveType !== 'slow-2g' && conn?.effectiveType !== '2g';
}
