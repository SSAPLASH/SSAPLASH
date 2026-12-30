// @vitest-environment happy-dom
// 곡 선택이 어떤 곡의 반주를 미리 받는지
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchRecommendations } from '@/api/song/recommendations';
import { fetchSimilarSongs } from '@/api/song/similarSongs';
import { getSong, listSongs } from '@/api/song/songs';
import { getBestRecords } from '@/api/play/plays';
import type { SongSummary } from '@/domain/song/songCatalog';
import { queryClient } from '@/runtime/queryClient';
import { useAuth } from '@/store/authStore';
import { useRecommendations } from '@/store/recommendationStore';
import { useSettings } from '@/store/settingsStore';
import { useSongs } from '@/store/songStore';
import { SongPicker } from './SongPicker';
import { useAccompanimentPrefetch } from './useAccompanimentPrefetch';

vi.mock('./useAccompanimentPrefetch', () => ({ useAccompanimentPrefetch: vi.fn() }));
vi.mock('@/api/song/recommendations', () => ({ fetchRecommendations: vi.fn(), postRecommendationClick: vi.fn() }));
vi.mock('@/api/song/similarSongs', () => ({ fetchSimilarSongs: vi.fn() }));
vi.mock('@/api/song/songs', () => {
  const listSongs = vi.fn();
  return { listSongs, getSong: vi.fn(), listAllSongs: vi.fn(async (p: object) => (await listSongs(p)).items) };
});
vi.mock('@/api/play/plays', () => ({ getBestRecords: vi.fn() }));
vi.mock('@/api/play/lessons', () => ({ fetchLessons: vi.fn(() => new Promise(() => {})), postLessonCompletion: vi.fn() }));

const song = (id: number, title: string, accompanimentStatus: SongSummary['accompanimentStatus']): SongSummary => ({
  id, title, artist: '가수', source: 'BUILTIN', status: 'READY', bpm: 100, timeSignature: '4/4', durationMs: 60000,
  hasAccompaniment: accompanimentStatus === 'READY', accompanimentStatus, songLevel: 'BEGINNER', difficulties: ['EASY'], createdAt: '', coverUrl: null, sheetId: null,
});
const last = () => vi.mocked(useAccompanimentPrefetch).mock.lastCall?.[0];
const choose = (title: string) => fireEvent.click(screen.getByText(title, { selector: '.play-st-name' }));
async function show(mode: 'play' | 'sheet', path = '/') {
  render(<MemoryRouter initialEntries={[path]}><SongPicker mode={mode} onStart={vi.fn()} /></MemoryRouter>);
  await screen.findByText('첫곡', { selector: '.play-st-name' });
}

beforeEach(() => {
  queryClient.clear();
  vi.mocked(useAccompanimentPrefetch).mockClear();
  vi.mocked(getBestRecords).mockReset().mockResolvedValue({ items: [] });
  vi.mocked(listSongs).mockReset().mockResolvedValue({ items: [song(1, '첫곡', 'READY'), song(2, '둘째곡', 'READY'), song(3, '반주없는곡', 'NONE')], hasNext: false });
  vi.mocked(getSong).mockReset().mockRejectedValue(new Error('no'));
  vi.mocked(fetchRecommendations).mockReset().mockResolvedValue({ requestId: 'r', strategy: 's', items: [] });
  vi.mocked(fetchSimilarSongs).mockReset().mockResolvedValue({ requestId: 's', strategy: 's', items: [] });
  useRecommendations.getState().resetForTest();
  useAuth.setState({ status: 'authenticated' });
  useSongs.setState({ source: 'api', scope: 'BUILTIN' });
  useSettings.setState({ accompaniment: true });
});
afterEach(() => {
  cleanup();
  useSettings.setState({ accompaniment: true });
});

it('자동으로 선택된 첫 곡은 받지 않고, 직접 고른 곡만 받는다', async () => {
  await show('play');
  expect(last()).toBeNull();
  choose('둘째곡');
  expect(last()).toBe(2);
  choose('반주없는곡');
  expect(last()).toBeNull();
});

it('주소로 고른 곡은 받는다', async () => {
  await show('play', '/?song=2');
  expect(last()).toBe(2);
});

it('악보 연습에서 반주를 꺼 두었으면 받지 않는다', async () => {
  useSettings.setState({ accompaniment: false });
  await show('sheet');
  choose('둘째곡');
  expect(last()).toBeNull();
});
