// 반주 받기를 나눠 쓴다. 미리 받기(곡 선택)와 재생기가 같은 파일을 원하면 한 번만 받고, 원하는 쪽이 모두 취소했을 때만 멈춘다.
import { accompanimentCache, accompanimentKey } from './accompanimentCache';
import { downloadBytes, type DownloadOptions } from './downloadBytes';

type OnProgress = NonNullable<DownloadOptions['onProgress']>;

interface Job {
  ctrl: AbortController;
  promise: Promise<ArrayBuffer>;
  /** 이 파일을 기다리는 쪽 */
  waiters: Set<{ onProgress?: OnProgress }>;
  /** 마지막으로 알린 진행. 늦게 합류한 쪽에 바로 알린다 */
  last: Parameters<OnProgress> | null;
}

/** 받는 중인 파일(서명 쿼리를 뺀 경로별) */
const jobs = new Map<string, Job>();

function startJob(url: string, key: string): Job {
  const ctrl = new AbortController();
  const waiters: Job['waiters'] = new Set();
  const onProgress: OnProgress = (...args) => {
    job.last = args;
    for (const w of waiters) w.onProgress?.(...args);
  };
  const promise = downloadBytes(url, { signal: ctrl.signal, onProgress })
    .then((data) => {
      accompanimentCache.set(url, data);
      return data;
    })
    .finally(() => {
      if (jobs.get(key) === job) jobs.delete(key);
    });
  const job: Job = { ctrl, promise, waiters, last: null };
  jobs.set(key, job);
  return job;
}

/** 반주 파일을 받는다. 받아 둔 파일이면 바로 주고, 받는 중이면 합류한다. 돌려준 바이트는 캐시와 같은 것이라 고치면 안 된다 */
export function loadAccompanimentBytes(url: string, { signal, onProgress }: DownloadOptions = {}): Promise<ArrayBuffer> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const cached = accompanimentCache.get(url);
  if (cached) return Promise.resolve(cached);
  const key = accompanimentKey(url);
  const job = jobs.get(key) ?? startJob(url, key);
  const waiter = { onProgress };
  job.waiters.add(waiter);
  if (job.last) onProgress?.(...job.last);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      job.waiters.delete(waiter);
      reject(signal?.reason);
      if (job.waiters.size > 0) return;
      // 취소한 작업에 뒤이어 합류하지 않게 먼저 지운다
      if (jobs.get(key) === job) jobs.delete(key);
      job.ctrl.abort(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    job.promise.then(resolve, reject).finally(() => {
      job.waiters.delete(waiter);
      signal?.removeEventListener('abort', onAbort);
    });
  });
}
