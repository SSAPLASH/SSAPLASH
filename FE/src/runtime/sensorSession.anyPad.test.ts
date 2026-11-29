// 「아무 데나 치기」 모드 검증(MODE-006): 덮어쓰기와 전 방향 패드 표를 함께 켜고 끄며, 모드 중 pushTable은 전 방향 표를 고른다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enterAnyPadMode, leaveAnyPadMode, pushTable, resetAnyPadModeForTest } from './sensorSession';
import { inputManager } from './sources';
import { BaseInputSource } from '@/input/source/InputSource';
import { decodeSetPadTable } from '@/input/stickProtocol';
import { padTableSync } from '@/input/padTableSync';
import { useLive } from '@/store/liveStore';
import { useSettings } from '@/store/settingsStore';
import type { InputSourceKind, ResolvedHit, SourceState, StickHitEvent, StickId } from '@/domain/events';

class MockSource extends BaseInputSource {
  readonly kind = 'ble' as InputSourceKind;
  readonly label = 'mock';
  sent: { bytes: Uint8Array; stickId?: StickId }[] = [];
  sendCommand(bytes: Uint8Array, stickId?: StickId): void {
    this.sent.push({ bytes, stickId });
  }
  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  set(s: SourceState): void {
    this.setState(s);
  }
  fire(e: StickHitEvent): void {
    this.emit(e);
  }
}

/** 보낸 SET_PAD_TABLE을 손별로 되읽어, 마지막으로 완성된 표의 패드 이름을 돌려준다 */
function tables(src: MockSource): { stickId?: StickId; pads: string[] }[] {
  const out: { stickId?: StickId; pads: string[] }[] = [];
  for (const s of src.sent) {
    const d = decodeSetPadTable(s.bytes);
    if (!d) continue;
    if (d.clear) out.push({ stickId: s.stickId, pads: [] });
    out.at(-1)!.pads.push(...d.entries.map((e) => e.pad));
  }
  return out;
}

let src: MockSource;
let hits: ResolvedHit[];
let offHit: () => void;

beforeEach(async () => {
  resetAnyPadModeForTest();
  inputManager.setPadOverride(null);
  src = new MockSource();
  await inputManager.attach(src);
  padTableSync.reset();
  padTableSync.setSource(src);
  src.set('connected');
  useSettings.setState({ stickAnchors: [null, null] });
  useLive.setState({ connected: [true, false] });
  hits = [];
  offHit = inputManager.onHit((h) => hits.push(h));
});

afterEach(async () => {
  offHit();
  resetAnyPadModeForTest();
  inputManager.setPadOverride(null);
  padTableSync.reset();
  await inputManager.detach('ble');
  useLive.setState({ connected: [false, false] });
});

const fire = (pad: StickHitEvent['pad'], timestamp: number) =>
  src.fire({ kind: 'hit', stickId: 0, timestamp, recvTime: timestamp, peakAccel: 4, pitch: 80, yaw: 170, pad, velocity: 90 });

describe('아무 데나 치기 모드', () => {
  it('켜면 연결된 손에만 전 방향 표(2개)가 나가고 손 타격이 스네어로 덮인다', () => {
    enterAnyPadMode();
    expect(tables(src)).toEqual([{ stickId: 0, pads: ['SNARE', 'SMALL_TOM'] }]);
    fire('SMALL_TOM', 1000);
    expect(hits[0]).toMatchObject({ pad: 'SNARE', padOverridden: true, firmwarePad: 'SMALL_TOM' });
  });

  it('끄면 그 손의 원래 표(세팅 전이면 기본 모델 표)가 다시 나가고 덮어쓰기가 풀린다', () => {
    pushTable(0);
    const before = tables(src).at(-1)!;
    enterAnyPadMode();
    leaveAnyPadMode();
    const all = tables(src);
    expect(all).toHaveLength(3);
    expect(all[2]).toEqual(before);
    expect(all[2].pads.length).toBeGreaterThan(2);
    fire('HIHAT', 1000);
    expect(hits[0]).toMatchObject({ pad: 'HIHAT' });
    expect(hits[0].padOverridden).toBeUndefined();
  });

  it('모드 중 새로 붙은 손에 보내는 표(pushTable)도 전 방향 표다', () => {
    enterAnyPadMode();
    pushTable(1);
    expect(tables(src).at(-1)).toEqual({ stickId: 1, pads: ['SNARE', 'SMALL_TOM'] });
  });

  it('두 번 들어가면 마지막 이탈에서만 꺼진다', () => {
    enterAnyPadMode();
    enterAnyPadMode();
    leaveAnyPadMode();
    expect(tables(src)).toHaveLength(1);
    fire(null, 1000);
    expect(hits[0]).toMatchObject({ pad: 'SNARE', padOverridden: true });
    leaveAnyPadMode();
    expect(tables(src)).toHaveLength(2);
    // 짝이 맞지 않는 이탈은 무시한다
    leaveAnyPadMode();
    enterAnyPadMode();
    expect(tables(src)).toHaveLength(3);
  });
});
