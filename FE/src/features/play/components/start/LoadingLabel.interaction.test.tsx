// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LoadProgress } from '@/audio/Accompaniment';
import { LoadingLabel } from './LoadingLabel';

afterEach(cleanup);

const text = (p: LoadProgress) => {
  render(<LoadingLabel progress={p} />);
  const out = [document.querySelector('.play-loading-text')?.textContent, screen.getByRole('status').textContent];
  cleanup();
  return out;
};

describe('LoadingLabel', () => {
  it('진행이 없으면 스피너다', () => {
    render(<LoadingLabel progress={null} />);
    expect(screen.getByLabelText('불러오는 중').className).toBe('spinner');
  });

  it('화면에는 1% 단위, 낭독에는 25% 단위로 알린다', () => {
    expect(text({ phase: 'download', loaded: 45, total: 100 })).toEqual(['반주 45%', '반주 불러오는 중 25%']);
    expect(text({ phase: 'download', loaded: 100, total: 100 })).toEqual(['반주 100%', '반주 불러오는 중 100%']);
  });

  it('크기를 모르면 받은 양을 보이고, 디코드 중이면 「준비 중」이다', () => {
    expect(text({ phase: 'download', loaded: 12_340_000, total: null })).toEqual(['반주 12.3MB', '반주 불러오는 중']);
    expect(text({ phase: 'decode' })).toEqual(['준비 중', '반주 준비 중']);
  });
});
