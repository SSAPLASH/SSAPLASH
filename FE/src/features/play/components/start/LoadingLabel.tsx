// ▶ 플레이 자리의 불러오는 중 표시. 반주를 받는 동안은 「반주 45%」, 푸는 동안은 「준비 중」, 그 전(채보 조회)은 스피너.
// 곡 선택 카드와 시작 확인 창이 같이 쓴다.
import type { LoadProgress } from '@/audio/Accompaniment';
import './loading-label.css';

/** 화면 낭독은 이 간격(%)으로만 알린다 — 1%마다 읽으면 다른 안내를 덮는다 */
const ANNOUNCE_STEP = 25;

const percentOf = (loaded: number, total: number) => Math.min(100, Math.floor((loaded / total) * 100));

function visibleText(p: LoadProgress): string {
  if (p.phase === 'decode') return '준비 중';
  // 크기를 모르면 받은 양만 보인다
  return p.total === null ? `반주 ${(p.loaded / 1_000_000).toFixed(1)}MB` : `반주 ${percentOf(p.loaded, p.total)}%`;
}

function spokenText(p: LoadProgress): string {
  if (p.phase === 'decode') return '반주 준비 중';
  if (p.total === null) return '반주 불러오는 중';
  return `반주 불러오는 중 ${Math.floor(percentOf(p.loaded, p.total) / ANNOUNCE_STEP) * ANNOUNCE_STEP}%`;
}

export function LoadingLabel({ progress }: { progress: LoadProgress | null }) {
  if (!progress) return <span className="spinner" role="status" aria-label="불러오는 중" />;
  return (
    <>
      <span className="play-loading-text" aria-hidden="true">
        {visibleText(progress)}
      </span>
      <span className="play-loading-spoken" role="status">
        {spokenText(progress)}
      </span>
    </>
  );
}
