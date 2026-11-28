// 미니게임 화면이 떠 있는 동안 「아무 데나 치기」 모드를 켠다(설계 MODE-006-minigame-any-pad-snare D2).
// 켜져 있으면 손 타격이 모두 스네어로 들어오므로, 화면은 패드 위치를 가리지 않고 타격을 센다.
import { useEffect } from 'react';
import { enterAnyPadMode, leaveAnyPadMode } from '@/runtime/sensorSession';

export function useAnySnare(): void {
  useEffect(() => {
    enterAnyPadMode();
    return () => leaveAnyPadMode();
  }, []);
}
