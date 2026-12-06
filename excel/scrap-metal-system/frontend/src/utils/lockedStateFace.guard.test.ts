import { describe, it, expect } from 'vitest';
import type { SlipTabState } from '../types';
import { LOCKED_VISUAL_STATES, getVisualState, isLockedVisualState } from './slipTabState';
import tabBarSrc from '../components/TabBar.tsx?raw';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import indexCssSrc from '../styles/index.css?raw';

// 本番ビルドには @types/node が無い。Node の fs ではなく Vite に素材を解決させる。
const STAMP_ASSETS = import.meta.glob('../../public/assets/stamp-*.png', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/**
 * 完了伝票の「顔」（層1〜4）のガード。
 *
 * <p>大王の指摘（2026-08-08）:「打印済・記帳済のページが編集できる画面と見分けられず、
 * 触ってから気づく」。直したのは 4 層 — タブが後退する / 本体が紙になる /
 * 出口が文脈依存 / 抜け穴を塞ぐ。どれも「静かに戻る」種類の改修なので、
 * 壊れたら気づける形でソースに固定する。</p>
 */
/**
 * 完了した伝票のタブ。`isDirty` は人の編集が無くても立つ（顧客カナの自動取得、
 * ロック側ツールバーの送信記録）ので、既定を true にして最悪ケースを既定にする。
 */
function doneTab(slipStatus: string, isDirty = true): SlipTabState {
  return {
    id: 't', plateNo: '8888', customerName: 'テスト商店', items: [],
    slipStatus, isDirty, savedSlipId: 1, savedSlipNo: '90018',
  } as unknown as SlipTabState;
}

describe('ロックは isDirty に左右されない', () => {
  // a819d0c で isLocked を slipStatus 直読みから visualState 由来へ変えたとき、
  // getVisualState が「PRINTED かつ isDirty」を 'modified' に落としていたため
  // 印刷済のロックが外れた。同じ形の退行を二度と通さないための固定。
  it.each([
    ['PRINTED', 'printed'],
    ['LEDGER_CONFIRMED', 'confirmed'],
    ['VOID', 'void'],
  ])('slipStatus=%s は isDirty=true でも %s のままロックされる', (status, expected) => {
    expect(getVisualState(doneTab(status, true))).toBe(expected);
    expect(isLockedVisualState(getVisualState(doneTab(status, true)))).toBe(true);
    expect(isLockedVisualState(getVisualState(doneTab(status, false)))).toBe(true);
  });

  it("'modified' は SAVED だけの状態（保存できる伝票にしか意味が無い）", () => {
    expect(getVisualState(doneTab('SAVED', true))).toBe('modified');
    expect(getVisualState(doneTab('SAVED', false))).toBe('saved');
    expect(isLockedVisualState('modified')).toBe(false);
  });
});

// ⚠️ **否定断言（.not.toContain）は材料が空だと必ず通る。**
// `index.css?raw` が vitest で長さ 0 になっていたせいで、このファイルの CSS 断言は
// 書いた日から空転していた（2026-08-14 に別窓が発見）。同じ形を二度とやらないため、
// 材料が本当に載っているかを最初に確かめる。ここが落ちたら以降の否定断言は全部無意味。
describe('前提: 断言の材料が空でない', () => {
  it.each([
    ['TabBar.tsx', () => tabBarSrc],
    ['SlipForm.tsx', () => slipFormSrc],
    ['NewSlip.tsx', () => newSlipSrc],
    ['index.css', () => indexCssSrc],
  ])('%s の ?raw が中身を持っている', (_name, get) => {
    expect(get().length).toBeGreaterThan(1000);
  });
});

describe('印刷後の支払区分ダイアログは撤去済み（大王の裁定 2026-08-09）', () => {
  // 月結契約の顧客は開単時点で既に月結（selectCustomer が顧客の既定を当てる）なので、
  // このダイアログは大多数で**同じ値をもう一度押させているだけ**だった（1日60〜90回）。
  // かつ `markPrinted` に paymentType を渡さなければ後端はミラーしないので、
  // **誤タップで月結が現金に落ちる唯一の経路**もこのダイアログだった。
  it('SlipForm に支払区分ダイアログの痕跡が残っていない', () => {
    expect(slipFormSrc).not.toContain('paymentTypeSlipId');
    expect(slipFormSrc).not.toContain('handlePaymentTypeSelect');
    expect(slipFormSrc).not.toContain('支払区分の確認');
  });

  it('印刷成功のあと markPrinted を自分で呼ぶ（ダイアログが担っていた仕事）', () => {
    // ここが抜けると印刷しても伝票が PRINTED にならず、記帳へ進めない
    // 待ちの上限付き（/evolve 段 1 A3・utils/printFailure の PRINT_MARK_TIMEOUT_MS）
    expect(slipFormSrc).toContain('slipApi.markPrinted(slipId, undefined, undefined, undefined, PRINT_MARK_TIMEOUT_MS)');
  });
});

describe('ロック状態の顔', () => {
  it('ロック対象の全状態が STATE_COLORS の正本に居る（欠けると描画時に落ちる）', () => {
    // SlipForm は STATE_COLORS[visualState][theme] と引くので、
    // キーが無い状態を LOCKED_VISUAL_STATES に足した瞬間に実行時例外になる。
    // 配色憲法⑤「新規状態は正本を先に直す」の機械的な担保でもある。
    for (const state of LOCKED_VISUAL_STATES) {
      const entry = new RegExp(`${state}:\\s*\\{[^}]*light:[^}]*dark:[^}]*\\}`).test(tabBarSrc);
      expect(entry, `STATE_COLORS に ${state} の light/dark が無い`).toBe(true);
    }
  });

  it('明細セルの disabled はロックを見る（Tab キーで完了伝票に入れてしまう穴）', () => {
    // 親の pointer-events-none はマウスしか止めない。行の有効性だけを見る
    // disabled={!active} が 1 つでも残っていると、そのセルにキーボードで入れる。
    // 外場へ戻してある間も同じ（itemsLocked はロックを必ず含む・大王 10-18 Q1）。外場が入力中の行（live.busy）も塞ぐ
    expect(slipFormSrc).toContain('const itemsLocked = isLocked || fieldReturned;');
    expect(slipFormSrc).toMatch(/const cellDisabled = !active \|\| itemsLocked( \|\| live\.busy)?;/);
    expect(slipFormSrc).not.toContain('disabled={!active}');
  });

  it('完了伝票では点滅させない（完了＝離れてよい、の意味と逆）', () => {
    // ⚠️ ここは元々 `index.css?raw` を見ていたが、**vitest では CSS の ?raw が
    //    長さ 0 で返る**（実測 2026-08-14）。否定断言は空文字に対して必ず通るので、
    //    この 2 行は書いた日から**何も守っていなかった**。
    //    CSS を材料にできない以上、載っている材料（TSX）で見る:
    //    クラス名が JSX の className に現れていなければ、CSS 側に定義が残っていても
    //    誰にも適用されない。
    const classUsage = /className=[^\n]*tab-confirmed-blink/;
    expect(classUsage.test(tabBarSrc)).toBe(false);
    expect(classUsage.test(slipFormSrc)).toBe(false);
  });

  it('出口ボタンは文脈依存の 1 つだけ（選ばせない）', () => {
    expect(slipFormSrc).toContain('{slipExit.label}');
    expect(slipFormSrc).toContain("slipExit.kind === 'switch'");
  });

  it('中央印章は明細カード内の二行表示で、読み上げを重複させない', () => {
    expect(slipFormSrc).toContain('slip-stamp__label');
    // 大印章と併用する小標（#604 で足し、Q-12 の復元でも残した）。消えても他の断言が通ってしまうので別に固定する
    expect(slipFormSrc).toContain('data-testid="view-mode-tag"');
    expect(slipFormSrc).toContain('slip-stamp__mode');
    // 文言は i18n の辞書へ引っ越した（三言語化）。構造（この行が在ること）と
    // 字面（日本語で何と出るか）を分けて見る — 守衛の対象は両方とも残す。
    expect(slipFormSrc).toContain("{t('slip.stamp.viewMode')}");
    expect(slipFormSrc).toContain('aria-hidden="true"');
    expect(slipFormSrc).toContain('role="status"');
  });

  it('印章の副題は日本語で「閲覧モード」と出る（辞書の字面）', async () => {
    const { jaJP } = await import('../i18n/locales/ja-JP');
    expect(jaJP['slip.stamp.viewMode']).toBe('閲覧モード');
  });

  it('紙モードでも明細カードの内部スクロールを塞がない', () => {
    const start = slipFormSrc.indexOf('{/* ===== 品目明細テーブル ===== */}');
    const end = slipFormSrc.indexOf('{/* ===== 合計フッター', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const detailCard = slipFormSrc.slice(start, end);
    const openingTag = detailCard.slice(0, detailCard.indexOf('>'));
    expect(openingTag).not.toContain('pointer-events-none');
    expect(detailCard).toContain('if (guardEdit() && !fieldReturned) handleCopyProductToNext(idx)');
    expect(detailCard).toContain('disabled={itemsLocked}');
  });

  it('旧販売タブの補完は応答側も PRINTED のときだけ反映する', () => {
    expect(newSlipSrc).toContain("res.data?.status !== 'PRINTED'");
  });

  it('印章は右上ではなく明細カード中央に固定し、長文と暗色の寸法を持つ', () => {
    const block = indexCssSrc.match(/\.slip-stamp\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(block).toContain('left: 50%');
    expect(block).toContain('top: 50%');
    expect(block).toContain('translate(-50%, -50%) rotate(-11deg)');
    expect(block).not.toContain('right:');
    expect(indexCssSrc).toContain('.slip-stamp--long .slip-stamp__label');
    expect(indexCssSrc).toContain('.dark .slip-stamp');
    expect(indexCssSrc).not.toMatch(/\.slip-stamp[^\n]*\{[^}]*animation:/s);
  });

  it('中央印章のフォールバックは UI バッジ化せず、明細を塞がない', () => {
    const block = indexCssSrc.match(/\.slip-stamp\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(block).toContain('opacity: 0.72');
    expect(block).toContain('mix-blend-mode: multiply');
    expect(block).toContain('solid currentColor');
    expect(block).toContain('width: max-content');
    expect(block).toContain('pointer-events: none');
    expect(indexCssSrc).toContain('.dark .slip-stamp');
    expect(indexCssSrc).toContain('mix-blend-mode: normal');
  });

  it('五つのロック状態は同じ実印母版の完成素材を使い、CSS の枠を重ねない', () => {
    const assets = [
      'stamp-printed-reference.png',
      'stamp-ledger-confirmed-reference.png',
      'stamp-sale-unconfirmed-reference.png',
      'stamp-sale-confirmed-reference.png',
      'stamp-void-reference.png',
    ];
    assets.forEach((asset) => {
      expect(slipFormSrc).toContain(`'/assets/${asset}'`);
      expect(Object.keys(STAMP_ASSETS).some(path => path.endsWith(`/public/assets/${asset}`))).toBe(true);
    });
    expect(slipFormSrc).toContain('slip-stamp--asset');
    expect(indexCssSrc).toContain('transform: translate(-50%, -50%);');
    expect(indexCssSrc).toContain('mask-image: none;');
  });

  // ⚠️ 実際に起きた退行（2026-08-08、売掛金窓の査読で発覚）:
  //    getVisualState が `(SAVED || PRINTED) && isDirty → 'modified'` を PRINTED より手前で
  //    判定していたため、**印刷済の伝票だけロックが外れていた**。
  //    `modified` は LOCKED_VISUAL_STATES に無いので isLocked=false になり、
  //    紙の顔もスタンプも出ず、編集も開き、**再印刷ボタンが画面から消える**。
  //    しかも isDirty は人が何もしなくても立つ（登録顧客の伝票を開くと顧客名カナの
  //    自動取得が updateTabField を呼び、ストアが無条件に isDirty:true にする）。
  it.each([
    ['PRINTED', 'printed'],
    ['LEDGER_CONFIRMED', 'confirmed'],
    ['VOID', 'void'],
  ])('%s は isDirty が立っていてもロックのまま（勝手に立つので条件にできない）', (slipStatus, expected) => {
    const dirty = { slipStatus, isDirty: true, savedSlipId: 1, items: [], serverDraftId: null } as never;
    const clean = { slipStatus, isDirty: false, savedSlipId: 1, items: [], serverDraftId: null } as never;
    expect(getVisualState(dirty)).toBe(expected);
    expect(getVisualState(clean)).toBe(expected);
    expect(isLockedVisualState(getVisualState(dirty))).toBe(true);
  });

  it('SAVED だけが isDirty で modified になれる（後端が更新を許すのはここだけ）', () => {
    const t = (isDirty: boolean) =>
      ({ slipStatus: 'SAVED', isDirty, savedSlipId: 1, items: [], serverDraftId: null }) as never;
    expect(getVisualState(t(true))).toBe('modified');
    expect(getVisualState(t(false))).toBe('saved');
    expect(isLockedVisualState('modified')).toBe(false);
  });
});
