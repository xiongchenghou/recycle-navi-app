import { describe, expect, it } from 'vitest';
import { CUES } from './counterPageVoice';
import { TAKE_BACK_CUES } from './counterTakeBackVoice';
import { PC_PERK_GENERIC } from './counterPerkPcVoice';
import { COUNTER_VOICE_FILE_DIR } from './counterVoiceFiles';

/**
 * 🔴 受付の声の録音は固定の名前で取る（大王 2026-11-12 問答卡「录音换成固定地址」）。
 * 構建の hash が名前に入ると、営業中に版を替えない iPad が録り直しの後に古い名前を取りに来て取れず、
 * 合成音声へ落ちる（11-12 に 59 回）。ここはその形へ戻させない守り。
 */

const sources = import.meta.glob('../**/*.{ts,tsx}', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const guideFiles = Object.keys(import.meta.glob('../../public/voice/guide/*.mp3')).map((p) => p.split('/').pop() as string);
const legacyCopies = Object.keys(import.meta.glob('../../public/assets/*.mp3')).map((p) => p.split('/').pop() as string);
const vercelJson = Object.values(import.meta.glob('../../vercel.json', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>);

const allUrls = [
  ...Object.values(CUES).flatMap((e) => [e.ja.url, e.en.url]),
  ...Object.values(TAKE_BACK_CUES).flatMap((e) => [e.ja.url, e.en.url]),
  PC_PERK_GENERIC.url,
];

describe('受付の声の録音は固定の名前で取る', () => {
  it('どの声の URL も public/voice/guide/ の実在のファイル名そのまま（構建の hash が入らない）', () => {
    // 母数: 頁の声・取り忘れ・PC の特典の全部（0 件だと下が空転する）
    expect(allUrls.length).toBeGreaterThanOrEqual(90);
    expect(guideFiles.length).toBeGreaterThanOrEqual(90);
    const onDisk = new Set(guideFiles);
    for (const url of allUrls) {
      expect(url.startsWith(COUNTER_VOICE_FILE_DIR), url).toBe(true);
      expect(onDisk.has(url.slice(COUNTER_VOICE_FILE_DIR.length)), url).toBe(true);
    }
    // URL の置き場と、上で数えた public/voice/guide/ が同じ所であること（ずれると全部 404 で合成音声へ落ちる）
    expect(COUNTER_VOICE_FILE_DIR).toBe('/voice/guide/');
    // 陰性対照: hash の付いた名前は置き場に無い
    expect(onDisk.has('ocr-voice-p03-ja-CCOfKcxx.mp3')).toBe(false);
  });

  it('前端のコードは録音を import しない（import すると Vite が名前へ hash を付ける）', () => {
    const files = Object.entries(sources).filter(([p]) => !/\.test\.tsx?$/.test(p));
    expect(files.length).toBeGreaterThan(300);
    expect(files.some(([p]) => p.endsWith('/counterPageVoice.ts'))).toBe(true);
    const offenders = files
      .filter(([, src]) => /from\s+['"][^'"]+\.(mp3|m4a|wav|ogg|aac)(\?[^'"]*)?['"]/.test(src))
      .map(([p]) => p);
    expect(offenders).toEqual([]);
  });

  it('録音を置いた場所へ immutable の緩存を掛けない（録り直しが古い録音のまま残る）', () => {
    expect(vercelJson.length).toBe(1);
    expect(vercelJson[0].length).toBeGreaterThan(20);
    expect(vercelJson[0]).not.toMatch(/immutable/);
  });

  it('過渡の写し（hash 付きの旧い名前）はもう置かない —— 戻すと録り直した後も旧い録音が配られ続ける', () => {
    // 2026-11-18 に消した（11-13 以降、受付 iPad が使う版は全部固定の名前を取る版・counter_ux_events.app_version で実測）
    // 母数: 同じ書き方の glob が固定の置き場では 90 本以上拾える（glob の空振りで緑になっているのではない）
    expect(guideFiles.length).toBeGreaterThanOrEqual(90);
    expect(legacyCopies).toEqual([]);
  });
});
