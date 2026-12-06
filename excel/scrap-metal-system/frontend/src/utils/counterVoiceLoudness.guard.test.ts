import { describe, expect, it } from 'vitest';
import measured from './counterVoiceLoudness.json';

/**
 * 🔴 受付の声の録音は<b>どれも同じくらいの大きさ</b>で鳴る（3.0 2026-11-13・OCR配音）。
 *
 * 11-13 の実測で 97 本のうち 32 本が -19 LUFS より小さく、いちばん小さい本は -30.3 LUFS だった（ほかは -16 前後）。
 * 客には「急に声が小さくなった」と聞こえる。どれも気づかれないまま本番に載っていた。
 *
 * 響度は試験の中では量れない（mp3 を解く道具が無い）ので、`scripts/measure-voice-loudness.sh` が ffmpeg で量った表
 * `counterVoiceLoudness.json` を読む。表が古くならないよう、<b>録音の中身（sha256）と表の sha256 が合わなければ赤</b>にする。
 * 録り直したら脚本を流して表を書き直すこと（量らずに数字だけ書き換えても、sha256 が合わない）。
 */

const TARGET_LUFS = -16;
const TOLERANCE = 3;

type Entry = { sha256: string; lufs: number };
const table = measured as Record<string, Entry>;

const files = import.meta.glob('../../public/voice/guide/*.mp3', { query: '?inline', import: 'default', eager: true }) as Record<string, string>;
const byName = Object.fromEntries(Object.entries(files).map(([p, dataUrl]) => [p.split('/').pop() as string, dataUrl]));

async function sha256OfDataUrl(dataUrl: string): Promise<string> {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

describe('受付の声: どの録音も同じくらいの大きさ', () => {
  it('響度の表は置き場の録音と 1 本ずつ対で、中身（sha256）も今の録音のもの', async () => {
    // 母数（glob が空振りすると下が空転して緑になる）
    expect(Object.keys(byName).length).toBeGreaterThanOrEqual(90);
    expect(Object.keys(table).sort()).toEqual(Object.keys(byName).sort());
    const stale: string[] = [];
    for (const [name, dataUrl] of Object.entries(byName)) {
      if ((await sha256OfDataUrl(dataUrl)) !== table[name].sha256) stale.push(name);
    }
    expect(stale, '録音が変わったのに表が古い → scripts/measure-voice-loudness.sh を流す').toEqual([]);
  });

  it(`どの録音も ${TARGET_LUFS}±${TOLERANCE} LUFS に入る`, () => {
    const off = Object.entries(table)
      .filter(([, e]) => Math.abs(e.lufs - TARGET_LUFS) > TOLERANCE)
      .map(([name, e]) => `${name} ${e.lufs}`)
      .sort();
    expect(off).toEqual([]);
  });
});
