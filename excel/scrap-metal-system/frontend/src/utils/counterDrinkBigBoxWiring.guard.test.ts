import { describe, expect, it } from 'vitest';

/**
 * 飲み物の大枠の配線の守衛（D 草稿 U8wR34・大王 2026-10-26）。
 *
 * <p>受付頁には描画試験が無いので、原文を読んで「開くのは『確定する』で送れたその時だけ」
 * 「見せた受付は覚えて二度と開かない」「PC が開き直したら下ろす」の 3 つの配線が在ることを断言する。</p>
 */
const sources = import.meta.glob('../pages/CounterTabletPage.tsx', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const page = sources['../pages/CounterTabletPage.tsx'] ?? '';
const finish = page.slice(page.indexOf('const finishAfterDetails = useCallback('), page.indexOf('const shownPlate = currentVisitPlate('));

describe('飲み物の大枠の配線', () => {
  it('母数: 受付頁と「確定する」の処理を読めている', () => {
    expect(page.length).toBeGreaterThan(10000);
    expect(finish).toMatch(/confirmCounterSession\(/);
  });

  it('🔴 開くのは「確定する」で送れた枝の中だけ（再読み込み・つなぎ直しでは開かない）', () => {
    expect(page.match(/setDrinkBigBoxFor\(session\.id\)/g)?.length).toBe(1);
    const sentBranch = finish.slice(finish.indexOf('if (sent) {'), finish.indexOf('} else if (!quick) finish();'));
    expect(sentBranch).toMatch(/counterDrinkBigBoxOpens\(\{ eligible: counterDrinkBigBoxEligible\(session\.displayJson, quick, perkSpecialMin\), sessionId: session\.id, seen \}\)/);
    expect(sentBranch).toMatch(/setDrinkBigBoxFor\(session\.id\)/);
  });

  it('🔴 大枠の上限は特典と同じ下限（useCounterPerk の specialMinYen・V185）—— 別々だと間の客に何も出ない', () => {
    expect(page).toMatch(/specialMinYen: perkSpecialMin\b[^}]*\} = useCounterPerk\(/);
  });

  it('🔴 見せた受付は端末と頁の内に覚える（PC の送り直しでもう一度押しても開かない）', () => {
    expect(finish).toMatch(/drinkBigBoxSeenRef\.current = addDrinkBigBoxSeen\(seen, session\.id\);\s*writeDrinkBigBoxSeen\(drinkBigBoxSeenRef\.current\);/);
    expect(finish).toMatch(/const seen = drinkBigBoxSeenRef\.current \?\? readDrinkBigBoxSeen\(\);/);
  });

  it('PC が明細を開き直したら下ろす・明細頁へは今の受付のときだけ渡す', () => {
    expect(page).toMatch(/useEffect\(\(\) => \{ if \(!awaitingPc\) setDrinkBigBoxFor\(null\); \}, \[awaitingPc\]\);/);
    expect(page).toMatch(/drinkBigBox=\{!slotStageVisible && session != null && drinkBigBoxFor === session\.id\}\s*onDrinkBigBoxClosed=\{\(\) => setDrinkBigBoxFor\(null\)\}/);
  });
});
