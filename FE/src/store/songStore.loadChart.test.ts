import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getChartAssets, getChartLatest } from '@/api/song/charts';
import { BUILTIN_CHARTS } from '@/domain/song/chart';
import { loadChart } from './songStore';

vi.mock('@/api/song/charts', () => ({ getChartLatest: vi.fn(), getChartAssets: vi.fn() }));
vi.mock('@/domain/song/chartMapping', () => ({ chartFromDetail: () => ({ ...BUILTIN_CHARTS[0], hasAccompaniment: false }) }));

const load = () => loadChart({ songId: 1, chartId: 11 });

beforeEach(() => {
  vi.mocked(getChartLatest).mockReset().mockResolvedValue({ chartVersionId: 111 } as never);
  vi.mocked(getChartAssets).mockReset();
});

describe('loadChart 자산', () => {
  it('조회가 실패하면 채보는 돌려주고 assetsFailed가 true다', async () => {
    vi.mocked(getChartAssets).mockRejectedValue(new Error('503'));
    const r = await load();
    expect(r.assets).toBeNull();
    expect(r.assetsFailed).toBe(true);
    expect(r.chart.notes.length).toBeGreaterThan(0);
  });

  it('반주가 없는 곡(accompanimentUrl null)은 실패가 아니다', async () => {
    vi.mocked(getChartAssets).mockResolvedValue({ accompanimentUrl: null } as never);
    const r = await load();
    expect(r.assetsFailed).toBe(false);
    expect(r.chart.hasAccompaniment).toBe(false);
  });

  it('반주가 있으면 채보에 표시한다', async () => {
    vi.mocked(getChartAssets).mockResolvedValue({ accompanimentUrl: 'https://x/a.flac' } as never);
    const r = await load();
    expect(r.assetsFailed).toBe(false);
    expect(r.chart.hasAccompaniment).toBe(true);
  });
});
