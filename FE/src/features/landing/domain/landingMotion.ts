// 랜딩 페이지 연출 수치 순수 함수 (시안 ssaplash 스크립트의 수식을 그대로 옮김). React·DOM 접근 없음.

// 시안 공통: 값을 a~b 범위로 자른다.
export const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));

// 시안 공통 span: 진행도 p가 a~b 구간에서 0→1이 되는 비율.
export const span = (p: number, a: number, b: number): number => clamp((p - a) / (b - a));

// 시안 공통 ease: 가속·감속 3차 곡선.
export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

// 시안 fill: 점 글자가 왼쪽부터 채워지는 clip-path 문자열.
export const fillClip = (f: number): string => `inset(0 ${(1 - f) * 100}% 0 0)`;

export interface HeroValues {
  photoScale: number;
  innerOpacity: number;
  /** 글자 묶음의 세로 이동. 화면 높이에 대한 비율(vh 숫자) */
  innerY: number;
  innerScale: number;
  /** 대각선 면의 세로 위치. 면 자신의 높이에 대한 비율(%). 100이면 화면 아래, 0이면 다 덮은 자리 */
  wipeY: number;
}

/** 히어로 대각선 면의 양 끝 높이 차(화면 높이 %). landing.css의 .lp-wipe 크기·모양과 맞춘다 */
const WIPE_SLANT = 22;

/** 히어로 대각선 면의 왼쪽·오른쪽 윗변 위치(화면 높이 %). 100 이상이면 화면 아래, 0 이하면 화면 위다 */
export function heroWipeEdge(p: number): { left: number; right: number } {
  const left = (1 - span(p, 0.15, 0.95)) * (100 + WIPE_SLANT);
  return { left, right: left - WIPE_SLANT };
}

// 1장 히어로: 사진 확대, 글자가 올라가며 사라짐, 대각선 면이 아래에서 올라와 덮음.
// 시안의 가속·감속 곡선은 면이 멈춤 → 스크롤의 4배 속도 → 멈춤으로 움직여 버벅이는 것처럼 보였다(S15P31A307-427).
// 글자와 면을 스크롤에 비례해 움직이고 구간을 겹쳐, 스크롤하는 동안 늘 무언가가 비슷한 속도로 움직이게 한다.
export function heroValues(p: number): HeroValues {
  const rise = span(p, 0, 0.5);
  const fade = span(p, 0.05, 0.5);
  return {
    photoScale: 1.06 + p * 0.14,
    innerOpacity: 1 - fade,
    innerY: -rise * 35,
    innerScale: 1 - rise * 0.04,
    wipeY: (heroWipeEdge(p).left / (100 + WIPE_SLANT)) * 100,
  };
}

// 시안 2장 한 문장: i번째 줄의 글자 채움 비율(0~1).
export const statementLineFill = (p: number, i: number): number =>
  easeInOutCubic(span(p, 0.05 + i * 0.3, 0.38 + i * 0.3));

// 시안 2장 한 문장: 보조 문구 투명도와 세로 이동.
export function statementSubValues(p: number): { opacity: number; y: number } {
  const sub = span(p, 0.72, 0.9);
  return { opacity: sub, y: (1 - sub) * 16 };
}

// 시안 3장 센서 스틱: 진행도를 3단계(0·1·2)로 나눈다.
export const stickStep = (p: number): 0 | 1 | 2 => (p < 0.34 ? 0 : p < 0.67 ? 1 : 2);

// 시안 3장 센서 스틱: 단계별 패드·IMU·BLE 그림 층 투명도.
export function stickLayers(step: number): { pad: number; imu: number; ble: number } {
  return {
    pad: step >= 1 ? 1 : 0,
    imu: step === 0 ? 1 : 0.25,
    ble: step === 2 ? 1 : 0,
  };
}

// 시안 4장 채보: 음원 → 드럼만 → 채보 세 층의 투명도.
export function chartLayerOpacity(p: number): [number, number, number] {
  const k = p * 2;
  return [
    1 - span(k, 0.55, 0.85),
    span(k, 0.55, 0.85) - span(k, 1.3, 1.6),
    span(k, 1.3, 1.6),
  ];
}

// 시안 4장 채보: 켜질 탭 번호(0·1·2).
export function chartTab(p: number): 0 | 1 | 2 {
  const k = p * 2;
  return k < 0.7 ? 0 : k < 1.45 ? 1 : 2;
}

// 시안 5장 모드 카드: 모션 줄이기용 최종 상태(위치 px, 기울기 deg).
export const MODE_CARD_FINAL = {
  y: [-24, 30, -40],
  rotate: [-3, 1.5, 3.5],
  opacity: 1,
} as const;

// 시안 5장 모드 카드: 아래에서 기울어진 채 올라와 자리 잡는 i번째 카드 값.
export function modeCardValues(
  p: number,
  i: number,
  viewportHeight: number,
): { y: number; rotate: number; opacity: number } {
  const e = easeInOutCubic(span(p, 0.02 + i * 0.12, 0.42 + i * 0.12));
  return {
    y: (1 - e) * viewportHeight * 0.9 + e * MODE_CARD_FINAL.y[i],
    rotate: (1 - e) * (i - 1) * 16 + e * MODE_CARD_FINAL.rotate[i],
    opacity: 0.3 + e * 0.7,
  };
}

export interface BillboardValues {
  x: number;
  rotateY: number;
  rotateZ: number;
  skewX: number;
  fill: number;
  neon: boolean;
  headOpacity: number;
}

// 시안 5장 전광판: 오른쪽에서 틀어진 채 들어와 정면이 되고, 끝에서 네온이 켜짐(x는 vw 숫자).
export function billboardValues(p: number): BillboardValues {
  const bw = easeInOutCubic(span(p, 0, 0.78));
  return {
    x: (1 - bw) * 55,
    rotateY: (1 - bw) * -38,
    rotateZ: (1 - bw) * -4,
    skewX: (1 - bw) * -10,
    fill: easeInOutCubic(span(p, 0.1, 0.8)),
    neon: p > 0.86,
    headOpacity: span(p, 0.72, 0.9),
  };
}

// 시안 5장 전광판: 시안과 같은 transform 문자열.
export function billboardTransform(p: number): string {
  const v = billboardValues(p);
  return `translateX(${v.x}vw) rotateY(${v.rotateY}deg) rotateZ(${v.rotateZ}deg) skewX(${v.skewX}deg)`;
}
