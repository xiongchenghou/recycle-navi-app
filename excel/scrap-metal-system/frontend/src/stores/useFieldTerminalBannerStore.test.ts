import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getFieldTerminalStatus = vi.fn();
vi.mock('../api/counterTerminals', () => ({ getFieldTerminalStatus: () => getFieldTerminalStatus() }));

import { __resetFieldTerminalBannerForTest, refreshFieldTerminalStatus, useFieldTerminalBannerStore } from './useFieldTerminalBannerStore';
import { useFieldFeatureStore } from './useFieldFeatureStore';

const status = (n: number) => ({ enabled: true, live: true, registered: 1, offline: [], dismissed: null,
  connected: Array.from({ length: n }, (_, i) => ({ name: `DT${i + 3}` })) });

beforeEach(() => {
  __resetFieldTerminalBannerForTest();
  useFieldFeatureStore.setState({ status: 'on' });
  getFieldTerminalStatus.mockReset();
});
afterEach(() => useFieldFeatureStore.setState({ status: 'unknown' }));

describe('外場端末のつながり（「外場へ回す」の可否）は OCR の班に左右されない（大王 10-30・Codex #1207）', () => {
  it('OCR の営業の班が閉じていても訊き、つながりを覚える（帯の fieldStatus は null のまま）', async () => {
    getFieldTerminalStatus.mockResolvedValue(status(1));
    await refreshFieldTerminalStatus(false, false);
    expect(useFieldTerminalBannerStore.getState().fieldTerminalConnected).toBe(true);
    expect(useFieldTerminalBannerStore.getState().fieldStatus).toBeNull();
  });

  it('OCR がテスト中でも訊く', async () => {
    getFieldTerminalStatus.mockResolvedValue(status(1));
    await refreshFieldTerminalStatus(true, true);
    expect(useFieldTerminalBannerStore.getState().fieldTerminalConnected).toBe(true);
    expect(useFieldTerminalBannerStore.getState().fieldStatus).toBeNull();
  });

  it('営業中・テスト外なら帯にも載る', async () => {
    getFieldTerminalStatus.mockResolvedValue(status(1));
    await refreshFieldTerminalStatus(true, false);
    expect(useFieldTerminalBannerStore.getState().fieldTerminalConnected).toBe(true);
    expect(useFieldTerminalBannerStore.getState().fieldStatus?.connected).toHaveLength(1);
  });

  it('0 台は false、読めなければ null、外場の開関が閉じていれば訊かずに null', async () => {
    getFieldTerminalStatus.mockResolvedValue(status(0));
    await refreshFieldTerminalStatus(false, false);
    expect(useFieldTerminalBannerStore.getState().fieldTerminalConnected).toBe(false);

    getFieldTerminalStatus.mockRejectedValue(new Error('net'));
    await refreshFieldTerminalStatus(false, false);
    expect(useFieldTerminalBannerStore.getState().fieldTerminalConnected).toBeNull();

    getFieldTerminalStatus.mockReset();
    useFieldFeatureStore.setState({ status: 'off' });
    await refreshFieldTerminalStatus(true, false);
    expect(getFieldTerminalStatus).not.toHaveBeenCalled();
    expect(useFieldTerminalBannerStore.getState().fieldTerminalConnected).toBeNull();
  });
});
