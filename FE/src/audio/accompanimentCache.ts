// 받은 반주 파일을 메모리에 잠깐 둔다. 다시 하기·곡을 오갈 때 같은 파일을 다시 받지 않게 한다.
// 디코드한 버퍼(5분에 100MB 넘음)가 아니라 받은 압축 바이트를 둔다. 새로고침하면 사라진다.

export const CACHE_MAX_SONGS = 2;
export const CACHE_MAX_BYTES = 80_000_000;

/** 같은 파일인지 가리는 키. 서명 URL은 발급할 때마다 쿼리가 달라지고, 경로(UUID)의 내용은 바뀌지 않는다 */
export function accompanimentKey(url: string): string {
  return url.split(/[?#]/, 1)[0];
}

export class AccompanimentCache {
  /** Map의 넣은 순서가 오래된 순서다 */
  private items = new Map<string, ArrayBuffer>();

  get(url: string): ArrayBuffer | null {
    const key = accompanimentKey(url);
    const data = this.items.get(key);
    if (!data) return null;
    // 방금 쓴 것을 맨 뒤로 옮긴다
    this.items.delete(key);
    this.items.set(key, data);
    return data;
  }

  set(url: string, data: ArrayBuffer): void {
    const key = accompanimentKey(url);
    this.items.delete(key);
    // 혼자서 한도를 넘는 파일은 두지 않는다(다른 곡까지 밀어내지 않게)
    if (data.byteLength > CACHE_MAX_BYTES) return;
    this.items.set(key, data);
    let total = 0;
    for (const d of this.items.values()) total += d.byteLength;
    for (const [k, d] of this.items) {
      if (this.items.size <= CACHE_MAX_SONGS && total <= CACHE_MAX_BYTES) break;
      this.items.delete(k);
      total -= d.byteLength;
    }
  }

  delete(url: string): void {
    this.items.delete(accompanimentKey(url));
  }

  clear(): void {
    this.items.clear();
  }
}

/** 앱 전체가 같이 쓴다. 로그인이 풀리면 app/authBootstrap이 비운다 */
export const accompanimentCache = new AccompanimentCache();
