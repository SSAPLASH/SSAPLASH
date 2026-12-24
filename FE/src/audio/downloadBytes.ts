// 큰 파일을 받으며 진행을 알린다(S3 서명 URL의 반주). 전체 제한 시간은 두지 않고, 새 데이터가 끊긴 시간만 본다
// — 느린 회선에서도 받고 있는 동안은 기다린다.

/** 새 데이터 없이 이만큼 지나면 실패로 본다(응답 헤더를 기다리는 시간도 센다) */
export const DOWNLOAD_STALL_MS = 15_000;
export const DOWNLOAD_STALL_TEXT = '반주를 받다가 연결이 멈췄습니다. 네트워크를 확인해 주세요.';

/** 크기를 모를 때 알리는 간격(0.1MB) */
const UNKNOWN_STEP_BYTES = 100_000;

export interface DownloadOptions {
  signal?: AbortSignal;
  /** total은 응답에 Content-Length가 없으면 null. 화면 갱신이 몰리지 않게 1%(크기를 모르면 0.1MB)마다 부른다 */
  onProgress?: (loaded: number, total: number | null) => void;
}

function totalOf(res: Response): number | null {
  // 압축 전송이면 Content-Length는 압축된 크기라 받은 양과 비교할 수 없다
  if (res.headers.get('content-encoding')) return null;
  const n = Number(res.headers.get('content-length'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function concat(chunks: Uint8Array[], size: number): ArrayBuffer {
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}

export async function downloadBytes(url: string, { signal, onProgress }: DownloadOptions = {}): Promise<ArrayBuffer> {
  signal?.throwIfAborted();
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctrl.abort(new Error(DOWNLOAD_STALL_TEXT)), DOWNLOAD_STALL_MS);
  };
  try {
    watch();
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit' });
    if (!res.ok) throw new Error(`반주 파일을 받지 못했습니다 (${res.status})`);
    if (!res.body) return await res.arrayBuffer();
    const total = totalOf(res);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    let lastStep = -1;
    for (;;) {
      watch();
      const { done, value } = await reader.read();
      ctrl.signal.throwIfAborted();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      const step = total === null ? Math.floor(loaded / UNKNOWN_STEP_BYTES) : Math.floor((loaded / total) * 100);
      if (step !== lastStep) {
        lastStep = step;
        onProgress?.(loaded, total);
      }
    }
    return concat(chunks, loaded);
  } catch (e) {
    // 취소·끊김은 브라우저가 던지는 오류 대신 처음 이유를 알린다
    throw ctrl.signal.aborted ? ctrl.signal.reason : e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
