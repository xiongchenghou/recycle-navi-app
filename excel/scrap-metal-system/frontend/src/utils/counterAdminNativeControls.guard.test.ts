import { describe, expect, it } from 'vitest';

/**
 * OCR 受付の管理画面に原生の部品を戻さない番人（/evolve v1 F1・大王 11-01「原生下拉＝没用心」）。
 *
 * <p>原生 `<select>`・ブラウザの `window.confirm`・素の checkbox のオン／オフは、
 * `components/ui/SelectMenu`・`components/ConfirmDialog`・`components/ui/Switch` へ置き換えた。
 * 新しい欄を足す人は隣の欄を見て書き写すので、1 つ戻ると増える。</p>
 *
 * <p>例外（理由つきで原生のまま）: 録画の再生頁の時刻欄 `type="time"` と位置の `type="range"`、
 * 声の「熟客」一覧の行の選択（表の複数選択は checkbox が正しい形）。</p>
 */

const sources = import.meta.glob(
  [
    '../pages/CounterPerksPage.tsx',
    '../pages/CounterUxStatsPage.tsx',
    '../pages/CounterDevicesPage.tsx',
    '../pages/CounterScreenPage.tsx',
    '../pages/SettingsHubPage.tsx',
    '../components/counter/CounterRecoveryDialog.tsx',
    '../components/settings/CounterVoiceSetPanel.tsx',
    '../components/settings/CounterVoiceFamiliarPanel.tsx',
    '../components/settings/CounterScreenRecordingPanel.tsx',
    '../components/settings/CounterSettingsHubSection.tsx',
  ],
  { eager: true, query: '?raw', import: 'default' },
) as Record<string, string>;

/** 熟客一覧の行選択だけは checkbox のまま（aria-label={it.name} の 1 か所） */
const ALLOWED_CHECKBOX = /<input type="checkbox" aria-label=\{it\.name\}/g;

describe('OCR 受付の管理画面に原生の部品を戻さない', () => {
  it('走査対象が全部読めている（陽性対照）', () => {
    expect(Object.keys(sources)).toHaveLength(10);
    for (const [path, src] of Object.entries(sources)) expect(src.length, path).toBeGreaterThan(500);
    // 置き換え先が実際に使われている＝探し方が効いている
    expect(Object.values(sources).filter(s => s.includes('<SelectMenu')).length).toBeGreaterThanOrEqual(4);
    expect(Object.values(sources).filter(s => s.includes('<Switch')).length).toBeGreaterThanOrEqual(5);
  });

  it('<select> と window.confirm と素の checkbox が無い', () => {
    const found: string[] = [];
    for (const [path, src] of Object.entries(sources)) {
      if (/<select[\s>]/.test(src)) found.push(`${path}: <select>`);
      if (/window\.confirm\(/.test(src)) found.push(`${path}: window.confirm`);
      const boxes = (src.match(/type="checkbox"/g) ?? []).length - (src.match(ALLOWED_CHECKBOX) ?? []).length;
      if (boxes > 0) found.push(`${path}: checkbox ×${boxes}`);
    }
    expect(found).toEqual([]);
  });
});
