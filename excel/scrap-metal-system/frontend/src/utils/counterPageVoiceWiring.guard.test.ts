import { describe, expect, it } from 'vitest';

/**
 * 頁の声の「配線」の守衛（A 査読 #872 P2）。
 *
 * <p>判断は `counterPageCue.ts` の純関数が試験で守られているが、受付頁・確認頁がその判断へ
 * <b>正しい材料を渡しているか</b>は描画試験が無く守られていなかった（渡す値を変えても緑のまま）。
 * ここは原文を読んで、2 つの配線が在ることを断言する。</p>
 */
const sources = import.meta.glob(['../pages/CounterTabletPage.tsx', '../components/counter/CounterFaces.tsx'], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const page = sources['../pages/CounterTabletPage.tsx'] ?? '';
const faces = sources['../components/counter/CounterFaces.tsx'] ?? '';

describe('頁の声の配線', () => {
  it('母数: 2 つの原文を読めている', () => {
    expect(page.length).toBeGreaterThan(10000);
    expect(faces.length).toBeGreaterThan(10000);
  });

  it('🔴 刻意の静音は受付頁で効果音の門と今の声に繋がっている／署名の第一笔で配音を止める（大王 2026-11-06）', () => {
    expect(page).toMatch(/setCounterSlotSfxOn\(!voiceSilenced\)/);
    expect(page).toMatch(/if \(voiceSilenced\) hushCounterVoiceNow\(\)/);
    expect(faces).toMatch(/hushCounterVoiceForSigning\(\)/);
  });

  it('🔴 確認頁の P09（証明書をお取りください）は取り忘れの合図と同じ判定を受け取る', () => {
    expect(page).toMatch(/idScannedHere=\{takeBackApplies\}/);
    expect(faces).toMatch(/scannedHere: idScannedHere\b/);
  });

  it('🔴 S1 は販売明細が届いたかを受け取る（明細未着の空画面で読まない）', () => {
    expect(page).toMatch(/saleItemsReady: \(display\.items\?\.length \?\? 0\) > 0/);
  });

  it('🔴 受付端末は会社設定の音声案内の開関を拾う（A 査読 #962・この 1 行が無いと切っても鳴り続ける）', () => {
    expect(page).toMatch(/^import \{ useCounterVoiceSwitchSync \} from '\.\.\/hooks\/useCounterVoiceSwitchSync';$/m);
    expect(page).toMatch(/^\s+useCounterVoiceSwitchSync\(session\?\.id \?\? null, Boolean\(credential\)\);$/m);
  });

  it('🔴 飲み物のご案内（10-25 方案 A）: 確定して PC を待つ間だけ判定し、声と帯の両方へ渡す', () => {
    // 5 万以上の特典の帯が出ている間は飲み物の一行を出さない（10-25 特典・帯が二重にならない）
    expect(page).toMatch(/const drinkNotice = awaitingPc && !perkHoldsBand \? counterDrinkNotice\(session\?\.displayJson, quick\) : null;/);
    expect(page).toMatch(/detailsReady, awaitingPc, companyFace: companyGate\?\.face \?\? null, drinkCue: drinkNotice\?\.cue \?\? null, perkCue,/);
    expect(page).toMatch(/awaitingPc=\{splitDetailsAwaitsPc\(\{ awaitingPc, turn: splitTurn, resign: splitResign != null, autoDone: splitAutoDoneFor === session\?\.id \}\)\}\s*drinkNotice=\{drinkNotice\}/);
  });

  it('🔴 完了画面は飲み物の便もふだんの 8 秒・p18（10-23 の 15 秒版を外した）', () => {
    expect(page).toMatch(/\}, DONE_FACE_MS\);/);
    // 回している客だけ slotEndDelayMs（上限 8 秒）待ってから同じ finish へ（大王 2026-11-07 全屏の機台）。ほかの客は待たない
    expect(page).toMatch(/if \(action === 'THANKS'\) \{[^}]*const wait = slotEndDelayMs\(slotBusyUntilRef\.current, Date\.now\(\)\);[\s\S]{0,160}?else finish\(\);\s*return;\s*\}/);
    expect(page).not.toMatch(/DrinkPerkFace|drinkPerk|drinkVoiceDue|DRINK_DONE_MS|DRINK_VOICE_DELAY_MS|counterDoneFaceMs|confirmedQuickRef/);
  });
});
