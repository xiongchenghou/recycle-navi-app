import { describe, it, expect } from 'vitest';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import tabCloseDialogSrc from '../components/TabCloseDialog.tsx?raw';

/**
 * 「保存できるか」の判定が canSaveTab の外に増えると、増えた側だけが古いままになり、
 * 画面の表示とボタンの挙動がずれる。M5 はまさにそれで、
 *   * TabCloseDialog:「顧客名 && 入力者 && 品目」→ 車号が空でも「保存可能」と表示
 *   * NewSlip の保存ループ: 同じ条件 → 満たさないタブを黙って continue
 * の 2 つの写しが本体(canSaveTab: 車号・顧客名・品目)からずれていた。
 *
 * jsdom を持たないためダイアログを描画して検証できない。
 * せめて「判定の写しが再び生えていないこと」だけはソースで固定する。
 */
describe('保存可否の判定は canSaveTab 一本に集約されている', () => {
  it('TabCloseDialog は canSaveTab を使い、独自条件（入力者）を持たない', () => {
    expect(tabCloseDialogSrc).toContain('canSaveTab(');
    // 入力者を見ていたのが「車号を見落とした写し」の正体
    expect(tabCloseDialogSrc).not.toContain('tab.operatorName');
  });

  it('NewSlip の保存ループは事前検査を通り、独自条件を持たない', () => {
    expect(newSlipSrc).toContain('planSaveAndClose(');
    expect(newSlipSrc).not.toContain('!!tab.operatorName');
    expect(newSlipSrc).not.toContain('!!t.operatorName');
  });

  it('保存できないタブを黙って読み飛ばさない（skip の痕跡が残っていない）', () => {
    expect(newSlipSrc).not.toContain('skip unsaveable tabs');
    // 中止したことと理由を必ず画面に出す（構造 — 三言語化後も原文に残る形）
    expect(newSlipSrc).toContain('describeUnsavableTabs(');
    expect(newSlipSrc).toContain("t('slip.saveClose.abortedUnsavable'");
  });

  // 三言語化（2026-09-01）で文言は i18n/locales/ へ移った。原文から字面が消えたので、
  // 字面の担保は日本語テーブル側で取る（ledgerStatsCaliber.guard.test.ts と同じ移し方）。
  it('日本語の文言が「中止した」と言い切っている', async () => {
    const { jaJP } = await import('../i18n/locales/ja-JP');
    expect(jaJP['slip.saveClose.abortedUnsavable']).toContain('閉じるのを中止しました');
  });
});

/**
 * V25(売鉄の外税化)で、伝票ごとの税率が「画面が持っていて送るもの」になった。
 * SlipForm と「保存して閉じる」は別々に CreateSlipRequest を組み立てているので、
 * 片方だけ税率を送ると、閉じるときだけ 8% の伝票が 10% で確定する — 画面が見せた
 * 金額と伝票・請求・売掛が 1 枚まるごとずれ、タブは閉じるので誰も気づかない。
 */
describe('税率(V25)は保存経路ごとに落ちない', () => {
  it('「保存して閉じる」も SlipForm と同じ条件で taxRate を送る', () => {
    expect(newSlipSrc).toContain("tab.slipType === 'SALE' && typeof tab.taxRate === 'number'");
    expect(newSlipSrc).toContain('{ taxRate: tab.taxRate }');
  });

  it('無条件送信になっていない（旧伝票を開いて保存し直しただけで外税に化ける）', () => {
    expect(newSlipSrc).not.toMatch(/^\s*taxRate: tab\.taxRate,\s*$/m);
  });
});

/**
 * 「下書きにして閉じる」は名前が「何も失わない」と読める。
 * doClose は closeAllTabs / closeOtherTabs でタブ配列を丸ごと置き換えるため、
 * 下書きにできないタブ(＝保存済み伝票を直している最中の未保存タブ)が混ざっていると
 * 打ち直した単価がそのまま消える。緑の成功トーストまで出る。
 */
describe('「下書きにして閉じる」は対象外タブを道連れにしない', () => {
  it('下書きにできないタブが1枚でもあれば中止する', () => {
    expect(newSlipSrc).toContain('const notDraftable = unsaved.filter(t => !canDraftTab(t));');
    expect(newSlipSrc).toContain("t('slip.draftClose.abortedNotDraftable'");
  });

  it('日本語の文言が「中止した」と言い切っている', async () => {
    const { jaJP } = await import('../i18n/locales/ja-JP');
    expect(jaJP['slip.draftClose.abortedNotDraftable'])
      .toContain('件は下書きにできないため、閉じるのを中止しました');
  });

  it('件数だけ知らせて閉じる旧挙動が残っていない', async () => {
    // ⚠️ この否定断言はソースを材料にすると三言語化で<b>自動的に空転する</b>
    //（原文から日本語が消えるので、旧文言が無いのは当たり前になる）。
    // 材料を日本語テーブルの値集合へ移して、守衛を生かしたままにする。
    const { jaJP } = await import('../i18n/locales/ja-JP');
    const values = Object.values(jaJP as Record<string, string>);
    expect(values.some(v => v.includes('件は下書き対象外のため、そのまま閉じました'))).toBe(false);
    expect(newSlipSrc).not.toContain('const notDrafted = unsaved.length - targets.length;');
  });

  it('中止したら直すべきタブへ連れて行く（ダイアログが画面を覆うため）', () => {
    expect(newSlipSrc).toContain('setActiveTab(notDraftable[0].id);');
  });
});
