import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Accompaniment } from './Accompaniment';
import { accompanimentCache } from './accompanimentCache';
import type { AudioEngine } from './AudioEngine';

beforeEach(() => accompanimentCache.clear());

function setup() {
  const sources: { playbackRate: { value: number }; start: ReturnType<typeof vi.fn> }[] = [];
  const ctx = {
    currentTime: 0,
    createBufferSource: () => {
      const s = {
        buffer: null as unknown,
        playbackRate: { value: 1 },
        onended: null as unknown,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      sources.push(s);
      return s;
    },
    decodeAudioData: vi.fn(async () => ({ duration: 60 })),
  };
  const engine = {
    context: ctx,
    accompanimentBus: {},
    perfToContextTime: () => 1,
    contextToPerfTime: () => 1000,
    ensure: async () => ctx,
  } as unknown as AudioEngine;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
  );
  return { acc: new Accompaniment(engine), engine, sources };
}

describe('Accompaniment setRate', () => {
  it('다음 start의 소스에 배속을 적용한다', async () => {
    const { acc, sources } = setup();
    await acc.load('https://x/a.mp3');
    acc.setRate(0.75);
    acc.start(1000, 0);
    expect(sources[0].playbackRate.value).toBe(0.75);
    vi.unstubAllGlobals();
  });

  it('재생 중 호출하면 현재 소스에도 적용하고, 잘못된 값은 1로 본다', async () => {
    const { acc, sources } = setup();
    await acc.load('https://x/a.mp3');
    acc.start(1000, 0);
    acc.setRate(0.75);
    expect(sources[0].playbackRate.value).toBe(0.75);
    acc.setRate(0);
    expect(sources[0].playbackRate.value).toBe(1);
    vi.unstubAllGlobals();
  });
});

describe('Accompaniment load 진행', () => {
  it('받는 동안 download, 디코드 직전에 decode를 알린다', async () => {
    const { acc } = setup();
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(8), { headers: { 'content-length': '8' } }));
    const seen: unknown[] = [];
    await acc.load('https://x/a.mp3', { onProgress: (p) => seen.push(p) });
    expect(seen).toEqual([{ phase: 'download', loaded: 8, total: 8 }, { phase: 'decode' }]);
    expect(acc.state).toBe('ready');
    vi.unstubAllGlobals();
  });
});

describe('Accompaniment 받은 파일 재사용', () => {
  /** 진짜 decodeAudioData처럼 넘겨받은 버퍼를 비운다(detach) */
  function detaching() {
    const s = setup();
    const lengths: number[] = [];
    const decode = vi.fn(async (d: ArrayBuffer) => {
      lengths.push(d.byteLength);
      structuredClone(d, { transfer: [d] });
      return { duration: 60 };
    });
    (s.engine.context as unknown as { decodeAudioData: unknown }).decodeAudioData = decode;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(new Uint8Array(8)));
    vi.stubGlobal('fetch', fetchMock);
    return { ...s, decode, lengths, fetchMock };
  }

  it('서명만 다른 같은 파일은 재생기를 새로 만들어도 한 번만 받고, 디코드 뒤에도 바이트가 온전하다', async () => {
    const { engine, fetchMock, lengths } = detaching();
    await new Accompaniment(engine).load('https://x/a.flac?X-Amz-Signature=1');
    const onProgress = vi.fn();
    await new Accompaniment(engine).load('https://x/a.flac?X-Amz-Signature=2', { onProgress });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lengths).toEqual([8, 8]);
    // 받지 않았으므로 디코드만 알린다
    expect(onProgress.mock.calls).toEqual([[{ phase: 'decode' }]]);
    vi.unstubAllGlobals();
  });

  it('같은 재생기에서 서명만 다르면 디코드도 다시 하지 않는다', async () => {
    const { acc, decode } = detaching();
    await acc.load('https://x/a.flac?s=1');
    await acc.load('https://x/a.flac?s=2');
    expect(decode).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('풀지 못한 파일은 남기지 않아 다시 시도하면 새로 받는다', async () => {
    const { acc, decode, fetchMock } = detaching();
    decode.mockRejectedValueOnce(new Error('깨진 파일'));
    await expect(acc.load('https://x/a.flac')).rejects.toThrow('깨진 파일');
    await acc.load('https://x/a.flac');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it('다른 곡을 받다 취소하고 돌아오면 준비 상태가 유지된다(늦게 끝난 취소가 error로 바꾸지 않는다)', async () => {
    const { acc, fetchMock } = detaching();
    await acc.load('https://x/a.flac');
    fetchMock.mockImplementationOnce((_u, init) => new Promise((_, rej) => init!.signal!.addEventListener('abort', () => rej(init!.signal!.reason))));
    const ctrl = new AbortController();
    const other = acc.load('https://x/b.flac', { signal: ctrl.signal }).catch(() => undefined);
    ctrl.abort();
    await acc.load('https://x/a.flac');
    await other;
    expect(acc.state).toBe('ready');
    vi.unstubAllGlobals();
  });
});

describe('Accompaniment audioPositionAt', () => {
  /** 오디오 시계가 performance.now보다 factor배 빠르게 흐르는 엔진(getOutputTimestamp를 매번 다시 읽는 변환과 같은 모양) */
  function drifting(factor: number) {
    const ctx = {
      currentTime: 0,
      createBufferSource: () => ({
        buffer: null as unknown,
        playbackRate: { value: 1 },
        onended: null as unknown,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }),
      decodeAudioData: vi.fn(async () => ({ duration: 600 })),
    };
    const engine = {
      context: ctx,
      accompanimentBus: {},
      perfToContextTime: (p: number) => 1 + ((p - 1000) / 1000) * factor,
      contextToPerfTime: (c: number) => 1000 + ((c - 1) * 1000) / factor,
      ensure: async () => ctx,
    } as unknown as AudioEngine;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
    );
    return new Accompaniment(engine);
  }

  it('오디오 시계 드리프트를 드러낸다: audioPositionAt은 분당 6ms씩 앞선다', async () => {
    const acc = drifting(1.0001);
    await acc.load('https://x/a.mp3');
    acc.start(1000, 0);
    expect(acc.audioPositionAt(500)).toBeNull();
    expect(acc.audioPositionAt(61_000)).toBeCloseTo(60_006, 3);
    vi.unstubAllGlobals();
  });

  it('배속 0.75를 곡 시각 축으로 환산하고, 재생 중 배속을 바꿔도 위치가 이어진다', async () => {
    const acc = drifting(1);
    await acc.load('https://x/a.mp3');
    acc.setRate(0.75);
    acc.start(1000, 2000);
    expect(acc.audioPositionAt(5000)).toBeCloseTo(2000 + 4000 * 0.75, 6);
    const spy = vi.spyOn(performance, 'now').mockReturnValue(5000);
    acc.setRate(1);
    spy.mockRestore();
    expect(acc.audioPositionAt(6000)).toBeCloseTo(2000 + 3000 + 1000, 6);
    vi.unstubAllGlobals();
  });

  it('재생 중이 아니면 null', async () => {
    const acc = drifting(1);
    await acc.load('https://x/a.mp3');
    expect(acc.audioPositionAt(2000)).toBeNull();
    vi.unstubAllGlobals();
  });
});
