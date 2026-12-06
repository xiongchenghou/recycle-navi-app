import { describe, expect, it } from 'vitest';
import { translate } from '../i18n';
import { NAV_ENTRIES, visibleEntries } from '../navConfig';
import { COUNTER_HUB_CARDS, counterHubStatus, visibleCounterHubCards, type Translate } from './counterSettingsHub';

const t: Translate = (key, vars) => translate('ja-JP', key, vars);

describe('visibleCounterHubCards（E1 の格は行き先の頁と同じ門）', () => {
  it('ADMIN は 6 格・並びは固定', () => {
    expect(visibleCounterHubCards(visibleEntries('ADMIN')).map(c => c.key))
      .toEqual(['devices', 'today', 'voice', 'perks', 'recording', 'stats']);
  });

  it('操作員は「今日の営業」と「特典」だけ・未ログインは 0', () => {
    expect(visibleCounterHubCards(visibleEntries('OPERATOR')).map(c => c.key)).toEqual(['today', 'perks']);
    expect(visibleCounterHubCards(visibleEntries(null))).toEqual([]);
  });

  it('門を借りる頁は全部ナビに実在する（改名で黙って消えない）', () => {
    const paths = new Set(NAV_ENTRIES.map(e => e.to));
    expect(COUNTER_HUB_CARDS).toHaveLength(6);
    for (const c of COUNTER_HUB_CARDS) expect(paths.has(c.gatePath), c.gatePath).toBe(true);
  });
});

describe('counterHubStatus（状態の 1 行）', () => {
  it('取れていない格は null（0 件と言わない）', () => {
    for (const c of COUNTER_HUB_CARDS) expect(counterHubStatus(c.key, {}, t)).toBeNull();
  });

  it('各格の文言', () => {
    expect(counterHubStatus('devices', { devices: { active: 2, connected: 1 } }, t))
      .toEqual({ text: '登録 2 台・接続中 1 台', tone: 'ok' });
    expect(counterHubStatus('devices', { devices: { active: 0, connected: 0 } }, t)?.tone).toBe('warn');
    expect(counterHubStatus('today', { today: { liveOpen: true, liveDevices: 1 } }, t)?.text).toBe('営業中・端末 1 台');
    expect(counterHubStatus('today', { today: { liveOpen: false, liveDevices: 0 } }, t)?.text).toBe('閉店中');
    expect(counterHubStatus('voice', { voice: { disabledCues: 0 } }, t)?.text).toBe('案内はすべてオン');
    expect(counterHubStatus('voice', { voice: { disabledCues: 3 } }, t)?.text).toBe('3 句をオフ');
    expect(counterHubStatus('perks', { perks: { enabledDrinks: 5, specialMinYen: 100000 } }, t)?.text)
      .toBe('飲み物 5 種・特典 ¥100,000 以上');
    expect(counterHubStatus('perks', { perks: { enabledDrinks: 0, specialMinYen: 0 } }, t)?.tone).toBe('warn');
    expect(counterHubStatus('recording', { recording: { enabled: false, percent: 0 } }, t)?.text).toBe('録画オフ');
    expect(counterHubStatus('recording', { recording: { enabled: true, percent: 92.4 } }, t))
      .toEqual({ text: '録画オン・容量 92% 使用', tone: 'warn' });
    expect(counterHubStatus('stats', { stats: { sessions: 0, completed: 0 } }, t)?.text).toBe('過去 7 日の受付なし');
    expect(counterHubStatus('stats', { stats: { sessions: 30, completed: 27 } }, t)?.text).toBe('過去 7 日 30 件・完了 90%');
  });
});
