import { describe, it, expect } from 'vitest';
import customerDetailModalSrc from '../components/CustomerDetailModal.tsx?raw';
import customerManagementSrc from '../pages/CustomerManagement.tsx?raw';
import customerSearchDropdownSrc from '../components/CustomerSearchDropdown.tsx?raw';
import slipPhotoPanelSrc from '../components/slip/SlipPhotoPanel.tsx?raw';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 「撮れるのに消せない」を防ぐ。
 *
 * 写真の削除ボタンが `opacity-0 group-hover:opacity-100` だと、
 * **タッチ端末にはホバーが無いので永久に押せない**。撮り間違えた 1 枚がその顧客に残り続ける。
 *
 * この repo は同じ形を一度踏んでいる（`TabBar.tsx:449-451`）:
 *   「PC 側の × は hidden md:block の中に居るため指では絶対に押せず、
 *     モバイルには『開いた伝票を畳む』手段が一つも無かった（大王の指摘 2026-08-08）」
 *
 * 直し方は `Dashboard.tsx:919` に既にある形に揃えた —
 * `opacity-100 md:opacity-0 md:group-hover:opacity-100`（桌面は従来どおりホバーで出る）。
 *
 * ⚠️ **描画テストではこれを守れない。** jsdom は CSS を評価せず `md:` の断点も持たないので、
 * 見えるかどうかを問えず、結局 class 文字列を見るだけになる（＝この守衛と同じことを
 * 遠回りにやるだけ）。**指で押せることの証明は実ブラウザでしか取れない。**
 */

/**
 * 写真の削除ボタン **だけ** を切り出す。
 *
 * ⚠️ 最初はファイル全体に「素の opacity-0 group-hover が無いこと」を張ったが、
 * **同じ形の別のボタンに当たって落ちた**（顧客削除・特徴編集・行内編集）。
 * それらも指では押せないが**今回の射程外**なので、断言を写真の削除に絞る。
 * 広すぎる断言は、直すべきでないものまで直せと言ってくるので守衛にならない。
 *
 * ⚠️ 見つからないと**空文字**を返す。否定断言は空文字に対して必ず通るので、
 * 下の「前提: 切り出しが空でない」を消してはいけない。
 * 名前を `sliceAround` にしないのは、testing/sourceGuards の同名関数が
 * **見つからなければ throw する**という逆の約束だから。同名で約束が違うのが一番危ない。
 */
function sliceLinesFrom(src: string, marker: string, lines = 8): string {
  const all = codeOnly(src).split('\n');
  const i = all.findIndex((l) => l.includes(marker));
  if (i < 0) return '';
  return all.slice(i, i + lines).join('\n');
}

const DELETE_BUTTONS: [string, () => string][] = [
  // 顧客詳細（**試運転で使うのはここ**。モバイルは全画面で開く）
  ['CustomerDetailModal', () => sliceLinesFrom(customerDetailModalSrc, 'handlePhotoDelete(i)')],
  // 顧客の編集モーダル
  ['CustomerManagement', () => sliceLinesFrom(customerManagementSrc, 'handleModalPhotoDelete(slotIdx)')],
  // 伝票の写真（V73）。**現場が撮って現場が消す**ので、モバイルで押せることは
  //   顧客写真より重い。ここを登録し忘れると新しい口だけが野放しになる
  ['SlipPhotoPanel', () => sliceLinesFrom(slipPhotoPanelSrc, 'void handleDelete(photo)')],
  // ⚠️ 候補一覧（CustomerSearchDropdown）は**わざと直していない**。
  //    あそこの削除は隅の小さい × ではなく `absolute inset-0 bg-black/40` の**全面遮罩**で、
  //    常時表示にすると 375px で写真がずっと 40% 暗くなる（実測）。
  //    しかも開単の候補は桌面の流れで、試運転（スマホ）では通らない。
  //    **直しすぎない**ほうが正しいと判断して撤回した。
];

describe('前提: 材料とコメント除去が壊れていない', () => {
  // 空の ?raw も、`accept="image/*"` をコメント開始と誤認する除去も、
  // どちらも下の否定断言を「合格」に化けさせる。判定は testing/sourceGuards に集約。
  it.each([
    ['CustomerDetailModal.tsx', customerDetailModalSrc],
    ['CustomerManagement.tsx', customerManagementSrc],
    ['CustomerSearchDropdown.tsx', customerSearchDropdownSrc],
    ['SlipPhotoPanel.tsx', slipPhotoPanelSrc],
  ])('%s が読めていて、除去でコードが消えていない', (name, src) => {
    expect(sourceMaterialProblems(name, src)).toEqual([]);
  });

  it.each(DELETE_BUTTONS)('%s の削除ボタンを見つけられている', (_n, get) => {
    expect(get().length).toBeGreaterThan(40);
  });
});

describe('写真の削除ボタンが、ホバーの無い端末でも押せる', () => {
  // 素の opacity-0 group-hover（md: 無し）に戻ると、指では永久に押せない
  it.each(DELETE_BUTTONS)('%s に「ホバー専用」が残っていない', (_n, get) => {
    expect(get()).not.toMatch(/(?<!md:)opacity-0\s+group-hover(\/\w+)?:opacity-100/);
  });

  it.each(DELETE_BUTTONS)('%s は md 未満で常時表示', (_n, get) => {
    expect(get()).toMatch(/opacity-100\s+md:opacity-0/);
  });
});

/**
 * 候補一覧の写真オーバーレイは**わざと桌面のまま据え置いた**。
 * あそこの削除は隅の小さい × ではなく `absolute inset-0 bg-black/40` の**全面遮罩**で、
 * 常時表示にすると 375px で写真がずっと 40% 暗くなる（実測）。
 * しかも開単の候補は桌面の流れで、試運転（スマホ）では通らない。
 * **直したつもりで見づらくする**ほうが害なので撤回した。
 */
describe('直しすぎていない', () => {
  it('候補一覧の全面遮罩は桌面のまま（375px で写真を暗くしない）', () => {
    expect(codeOnly(customerSearchDropdownSrc)).toContain('opacity-0 group-hover/photo:opacity-100');
  });
});

describe('桌面の見た目は変えていない', () => {
  // md: が外れると桌面でも赤い × が写真の上に居座る
  it.each(DELETE_BUTTONS)('%s は桌面では従来どおりホバーで出す', (_n, get) => {
    expect(get()).toMatch(/md:group-hover(\/\w+)?:opacity-100/);
  });
});
