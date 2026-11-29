// @vitest-environment happy-dom
// useAnySnare 검증: 마운트 때 「아무 데나 치기」를 한 번 켜고, 언마운트 때 한 번 끈다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useAnySnare } from '@/features/mini/useAnySnare';
import { enterAnyPadMode, leaveAnyPadMode } from '@/runtime/sensorSession';

vi.mock('@/runtime/sensorSession', () => ({ enterAnyPadMode: vi.fn(), leaveAnyPadMode: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useAnySnare', () => {
  it('마운트 때 enter를 한 번 부르고 leave는 부르지 않는다', () => {
    renderHook(() => useAnySnare());
    expect(enterAnyPadMode).toHaveBeenCalledTimes(1);
    expect(leaveAnyPadMode).not.toHaveBeenCalled();
  });

  it('언마운트 때 leave를 한 번 부른다', () => {
    const { unmount } = renderHook(() => useAnySnare());
    unmount();
    expect(enterAnyPadMode).toHaveBeenCalledTimes(1);
    expect(leaveAnyPadMode).toHaveBeenCalledTimes(1);
  });

  it('다시 그려도 enter를 더 부르지 않는다', () => {
    const { rerender } = renderHook(() => useAnySnare());
    rerender();
    expect(enterAnyPadMode).toHaveBeenCalledTimes(1);
  });
});
