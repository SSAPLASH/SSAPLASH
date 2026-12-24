import { describe, expect, it } from 'vitest';
import { AccompanimentCache, accompanimentKey, CACHE_MAX_BYTES } from './accompanimentCache';

const url = (name: string, sig = '1') => `https://x/${name}.flac?X-Amz-Signature=${sig}`;

describe('accompanimentCache', () => {
  it('키는 쿼리를 뺀 URL이다', () => {
    expect(accompanimentKey(url('a', '1'))).toBe('https://x/a.flac');
    expect(accompanimentKey('/dev-accompaniment.wav')).toBe('/dev-accompaniment.wav');
  });

  it('최근 쓴 두 곡만 남긴다', () => {
    const c = new AccompanimentCache();
    c.set(url('a'), new ArrayBuffer(1));
    c.set(url('b'), new ArrayBuffer(1));
    // a를 다시 써서 b가 가장 오래된 곡이 된다
    expect(c.get(url('a', '2'))).not.toBeNull();
    c.set(url('c'), new ArrayBuffer(1));
    expect(c.get(url('b'))).toBeNull();
    expect(c.get(url('a'))).not.toBeNull();
    expect(c.get(url('c'))).not.toBeNull();
  });

  it('합계가 80MB를 넘으면 오래된 곡부터 지우고, 혼자 넘는 파일은 두지 않는다', () => {
    const c = new AccompanimentCache();
    c.set(url('a'), new ArrayBuffer(CACHE_MAX_BYTES / 2));
    c.set(url('b'), new ArrayBuffer(CACHE_MAX_BYTES / 2 + 1));
    expect(c.get(url('a'))).toBeNull();
    expect(c.get(url('b'))).not.toBeNull();
    c.set(url('huge'), new ArrayBuffer(CACHE_MAX_BYTES + 1));
    expect(c.get(url('huge'))).toBeNull();
    expect(c.get(url('b'))).not.toBeNull();
  });

  it('delete·clear로 지운다', () => {
    const c = new AccompanimentCache();
    c.set(url('a'), new ArrayBuffer(1));
    c.delete(url('a', '9'));
    expect(c.get(url('a'))).toBeNull();
    c.set(url('b'), new ArrayBuffer(1));
    c.clear();
    expect(c.get(url('b'))).toBeNull();
  });
});
