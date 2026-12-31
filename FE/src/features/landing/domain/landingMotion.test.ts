import { describe, expect, it } from 'vitest';
import {
  MODE_CARD_FINAL,
  billboardTransform,
  billboardValues,
  chartLayerOpacity,
  chartTab,
  clamp,
  easeInOutCubic,
  fillClip,
  heroValues,
  heroWipeEdge,
  modeCardValues,
  span,
  statementLineFill,
  statementSubValues,
  stickLayers,
  stickStep,
} from './landingMotion';

describe('landingMotion 공통', () => {
  it('clamp·span·ease', () => {
    expect(clamp(2)).toBe(1);
    expect(clamp(-1)).toBe(0);
    expect(span(0.5, 0.25, 0.75)).toBeCloseTo(0.5);
    expect(span(0, 0.25, 0.75)).toBe(0);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
    expect(easeInOutCubic(1)).toBeCloseTo(1);
  });

  it('fillClip', () => {
    expect(fillClip(0)).toBe('inset(0 100% 0 0)');
    expect(fillClip(0.25)).toBe('inset(0 75% 0 0)');
    expect(fillClip(1)).toBe('inset(0 0% 0 0)');
  });
});

describe('히어로', () => {
  /** 연출 구간의 스크롤 거리(화면 높이 %). 장면 220vh에서 화면 100vh를 뺀 값 */
  const SCROLL = 120;
  const STEPS = 240;
  const at = (i: number) => i / STEPS;
  const middle = (p: number) => {
    const e = heroWipeEdge(p);
    return (e.left + e.right) / 2;
  };

  it('진행도 0: 글자는 제자리, 면은 화면 아래에 있어 보이지 않는다', () => {
    const v = heroValues(0);
    expect(v.photoScale).toBeCloseTo(1.06);
    expect(v.innerOpacity).toBe(1);
    expect(v.innerY).toBeCloseTo(0);
    expect(v.innerScale).toBe(1);
    expect(v.wipeY).toBeCloseTo(100);
    expect(heroWipeEdge(0).right).toBeCloseTo(100);
  });

  it('진행도 1: 글자는 사라지고 면이 화면을 모두 덮는다', () => {
    const v = heroValues(1);
    expect(v.photoScale).toBeCloseTo(1.2);
    expect(v.innerOpacity).toBe(0);
    expect(v.innerY).toBeCloseTo(-35);
    expect(v.innerScale).toBeCloseTo(0.96);
    expect(v.wipeY).toBeCloseTo(0);
    expect(heroWipeEdge(1)).toEqual({ left: 0, right: -22 });
  });

  it('글자는 절반까지 올라가며 사라진다', () => {
    const v = heroValues(0.275);
    expect(v.innerOpacity).toBeCloseTo(0.5);
    expect(v.innerY).toBeCloseTo(-19.25);
    expect(heroValues(0.5).innerOpacity).toBeCloseTo(0);
  });

  it('면은 어느 구간에서도 스크롤의 1.5배보다 빠르지 않고 되돌아가지 않는다', () => {
    for (let i = 1; i <= STEPS; i++) {
      const speed = (middle(at(i - 1)) - middle(at(i))) / (SCROLL / STEPS);
      expect(speed).toBeGreaterThanOrEqual(0);
      expect(speed).toBeLessThanOrEqual(1.5);
    }
  });

  it('면이 다 덮는 95% 지점까지 글자나 면이 멈추는 구간이 없다', () => {
    for (let i = 1; at(i) <= 0.95; i++) {
      const moved = Math.abs(heroValues(at(i)).innerY - heroValues(at(i - 1)).innerY) + Math.abs(middle(at(i)) - middle(at(i - 1)));
      // 스크롤 거리의 절반 이상은 늘 움직인다
      expect(moved).toBeGreaterThanOrEqual((SCROLL / STEPS) * 0.5);
    }
  });
});

describe('한 문장', () => {
  it('줄별 채움 구간', () => {
    expect(statementLineFill(0.05, 0)).toBe(0);
    expect(statementLineFill(0.215, 0)).toBeCloseTo(0.5);
    expect(statementLineFill(0.38, 0)).toBeCloseTo(1);
    expect(statementLineFill(0.35, 1)).toBe(0);
    expect(statementLineFill(0.68, 1)).toBeCloseTo(1);
    expect(statementLineFill(0.65, 2)).toBe(0);
    expect(statementLineFill(1, 2)).toBeCloseTo(1);
  });

  it('보조 문구', () => {
    expect(statementSubValues(0.72)).toEqual({ opacity: 0, y: 16 });
    const mid = statementSubValues(0.81);
    expect(mid.opacity).toBeCloseTo(0.5);
    expect(mid.y).toBeCloseTo(8);
    expect(statementSubValues(1)).toEqual({ opacity: 1, y: 0 });
  });
});

describe('센서 스틱 단계', () => {
  it('경계 .34/.67', () => {
    expect(stickStep(0)).toBe(0);
    expect(stickStep(0.33)).toBe(0);
    expect(stickStep(0.34)).toBe(1);
    expect(stickStep(0.66)).toBe(1);
    expect(stickStep(0.67)).toBe(2);
    expect(stickStep(1)).toBe(2);
  });

  it('층 투명도', () => {
    expect(stickLayers(0)).toEqual({ pad: 0, imu: 1, ble: 0 });
    expect(stickLayers(1)).toEqual({ pad: 1, imu: 0.25, ble: 0 });
    expect(stickLayers(2)).toEqual({ pad: 1, imu: 0.25, ble: 1 });
  });
});

describe('채보', () => {
  it('층 투명도', () => {
    const z = chartLayerOpacity(0);
    expect(z[0]).toBe(1);
    expect(z[1]).toBe(0);
    expect(z[2]).toBe(0);
    const a = chartLayerOpacity(0.3); // k=.6 → span=1/6
    expect(a[0]).toBeCloseTo(1 - 1 / 6);
    expect(a[1]).toBeCloseTo(1 / 6);
    expect(a[2]).toBe(0);
    const b = chartLayerOpacity(0.5); // k=1: 드럼만
    expect(b[0]).toBeCloseTo(0);
    expect(b[1]).toBeCloseTo(1);
    expect(b[2]).toBe(0);
    const c = chartLayerOpacity(1);
    expect(c[0]).toBeCloseTo(0);
    expect(c[1]).toBeCloseTo(0);
    expect(c[2]).toBeCloseTo(1);
  });

  it('탭 경계 k<.7, k<1.45', () => {
    expect(chartTab(0)).toBe(0);
    expect(chartTab(0.34)).toBe(0); // k=.68
    expect(chartTab(0.35)).toBe(1); // k=.70
    expect(chartTab(0.72)).toBe(1); // k=1.44
    expect(chartTab(0.73)).toBe(2); // k=1.46
    expect(chartTab(1)).toBe(2);
  });
});

describe('모드 카드', () => {
  it('진행도 1은 최종 상태', () => {
    for (let i = 0; i < 3; i++) {
      const v = modeCardValues(1, i, 800);
      expect(v.y).toBeCloseTo(MODE_CARD_FINAL.y[i]);
      expect(v.rotate).toBeCloseTo(MODE_CARD_FINAL.rotate[i]);
      expect(v.opacity).toBeCloseTo(1);
    }
    expect(MODE_CARD_FINAL.y).toEqual([-24, 30, -40]);
    expect(MODE_CARD_FINAL.rotate).toEqual([-3, 1.5, 3.5]);
  });

  it('진행도 0은 화면 아래에서 기울어진 상태', () => {
    expect(modeCardValues(0, 1, 800).y).toBeCloseTo(720);
    expect(modeCardValues(0, 1, 800).rotate).toBeCloseTo(0);
    expect(modeCardValues(0, 1, 800).opacity).toBeCloseTo(0.3);
    expect(modeCardValues(0, 0, 800).rotate).toBeCloseTo(-16);
    expect(modeCardValues(0, 2, 800).rotate).toBeCloseTo(16);
  });

  it('카드 시작 구간은 i마다 .12씩 늦다', () => {
    expect(modeCardValues(0.2, 2, 800).opacity).toBeCloseTo(
      0.3 + 0.7 * easeInOutCubic(span(0.2, 0.26, 0.66)),
    );
    expect(modeCardValues(0.14, 1, 800).y).toBeCloseTo(720); // 2번째 카드는 .14부터
  });
});

describe('전광판', () => {
  it('진행도 0', () => {
    const v = billboardValues(0);
    expect(v.x).toBeCloseTo(55);
    expect(v.rotateY).toBeCloseTo(-38);
    expect(v.rotateZ).toBeCloseTo(-4);
    expect(v.skewX).toBeCloseTo(-10);
    expect(v.fill).toBe(0);
    expect(v.neon).toBe(false);
    expect(v.headOpacity).toBe(0);
    expect(billboardTransform(0)).toBe(
      'translateX(55vw) rotateY(-38deg) rotateZ(-4deg) skewX(-10deg)',
    );
  });

  it('진행도 1은 정면·채움 완료', () => {
    const v = billboardValues(1);
    expect(v.x).toBeCloseTo(0);
    expect(v.rotateY).toBeCloseTo(0);
    expect(v.fill).toBeCloseTo(1);
    expect(v.neon).toBe(true);
    expect(v.headOpacity).toBe(1);
  });

  it('네온 경계 .86', () => {
    expect(billboardValues(0.86).neon).toBe(false);
    expect(billboardValues(0.87).neon).toBe(true);
  });

  it('진행도 .5 중간값', () => {
    const bw = easeInOutCubic(0.5 / 0.78);
    const v = billboardValues(0.5);
    expect(v.x).toBeCloseTo((1 - bw) * 55);
    expect(v.fill).toBeCloseTo(easeInOutCubic(0.4 / 0.7));
  });
});
