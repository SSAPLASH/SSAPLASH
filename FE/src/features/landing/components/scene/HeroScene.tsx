// 1 히어로: 사진 배경 + 서비스명 + 모드 카드 3개 + 스크롤 안내.
// 연출 모드: 사진이 다가오고 글자는 위로 올라가며 사라지고 대각선 면이 아래에서 올라와 덮는다. 모션 줄이기: 연출 없이 일반 흐름.
import { m, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { useRef } from 'react';
import { ScrollCue } from '@/features/landing/components/ScrollCue';
import { HERO_COPY, HERO_PHOTO, LANDING_MODES, type LandingModeKey } from '@/features/landing/components/landingContent';
import { heroValues } from '@/features/landing/domain/landingMotion';
import { useSceneProgress } from './useSceneProgress';

/**
 * 휠의 계단 같은 입력을 부드럽게 잇는 보정. 약 0.1초 늦게 따라오고 튕기지 않는다(임계 감쇠: damping = 2√stiffness).
 * 페이지 스크롤은 그대로 두고 연출 값에만 건다. 처음 잰 스크롤 위치에는 애니메이션 없이 바로 맞춘다
 */
const SMOOTH = { stiffness: 500, damping: 45, restDelta: 0.0005, skipInitialAnimation: true };

interface Props {
  onMode: (key: LandingModeKey) => void;
  onScrollDown: () => void;
}

export function HeroScene({ onMode, onScrollDown }: Props) {
  const reduce = useReducedMotion() ?? false;
  const ref = useRef<HTMLElement>(null);
  const progress = useSpring(useSceneProgress(ref), SMOOTH);
  const photoScale = useTransform(progress, (p) => heroValues(p).photoScale);
  const innerOpacity = useTransform(progress, (p) => heroValues(p).innerOpacity);
  const innerY = useTransform(progress, (p) => `${heroValues(p).innerY}vh`);
  const innerScale = useTransform(progress, (p) => heroValues(p).innerScale);
  const wipeY = useTransform(progress, (p) => `${heroValues(p).wipeY}%`);

  return (
    <section ref={ref} className={reduce ? 'lp-scene lp-hero lp-static' : 'lp-scene lp-hero'} id="hero">
      <div className="lp-sticky">
        <m.div
          className="lp-photo"
          style={{ backgroundImage: `url(${HERO_PHOTO})`, ...(reduce ? null : { scale: photoScale }) }}
          aria-hidden="true"
        />
        <div className="lp-beam" aria-hidden="true" />
        <div className="lp-shade" aria-hidden="true" />

        <m.div className="lp-hero-inner" style={reduce ? undefined : { opacity: innerOpacity, y: innerY, scale: innerScale }}>
          <div>
            <p className="lp-eyebrow">{HERO_COPY.eyebrow}</p>
            {/* 서비스명은 워드마크 이미지로 그리고, alt로 h1 제목 의미를 남긴다 */}
            <h1 className="lp-title">
              <img src="/images/ssaplash-wordmark.webp" alt={HERO_COPY.title} width={744} height={96} draggable={false} />
            </h1>
            <p className="lp-slogan">{HERO_COPY.slogan}</p>
            <p className="lp-slogan-sub">{HERO_COPY.sub}</p>
          </div>
          <div className="lp-hero-bottom">
            <div className="lp-modes">
              {LANDING_MODES.map((mode) => (
                <button
                  key={mode.key}
                  type="button"
                  className="lp-mode"
                  aria-label={`${mode.name} 모드로 시작`}
                  aria-keyshortcuts={mode.shortcut}
                  onClick={() => onMode(mode.key)}
                >
                  <span className="lp-mode-key" aria-hidden="true">
                    {mode.shortcut}
                  </span>
                  <span className="lp-mode-name">{mode.name}</span>
                  <span className="lp-mode-en">{mode.en}</span>
                  <span className="lp-mode-desc">{mode.heroDesc}</span>
                </button>
              ))}
            </div>
            <ScrollCue onClick={onScrollDown} />
          </div>
        </m.div>

        {reduce ? null : (
          // 모양은 안쪽에 고정하고 바깥을 통째로 옮긴다. clip-path를 프레임마다 바꾸면 화면 전체를 다시 그려 멈춘다
          <m.div className="lp-wipe" style={{ y: wipeY }} aria-hidden="true">
            <div className="lp-wipe-face">
              <div className="lp-bars">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n}>
                    <span>{n}</span>
                  </div>
                ))}
              </div>
            </div>
          </m.div>
        )}
      </div>
    </section>
  );
}
