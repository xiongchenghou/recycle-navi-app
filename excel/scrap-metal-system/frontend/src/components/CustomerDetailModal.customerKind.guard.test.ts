import { describe, it, expect } from 'vitest';
import src from './CustomerDetailModal.tsx?raw';
import draftSrc from '../utils/customerProfileDraft.ts?raw';
// 欄の部品は 2026-10-25 に新規顧客の窓と共用するため customer/CustomerProfileFields.tsx へ移った
import fieldsSrc from './customer/CustomerProfileFields.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from '../utils/testing/sourceGuards';

/**
 * 🔴 <b>顧客区分は専用の意図フラグでだけ書く。</b>
 *
 * <p>`profileFieldsUpdate` へ相乗りさせると、<b>証件を反映するたびに顧客区分が黙って消える</b>
 * —— あちらは「address / birthDate / idDocumentNo を<b>3 つまとめて</b>書く（欠けた列は NULL）」
 * という契約で、OCR の反映がそのフラグを立てて 3 項目だけ送るから。
 * 後端の `CustomerDTO` にも同じ注記が在る。</p>
 *
 * <p><b>なぜ描画テストでは足りないか。</b>この壊れ方は「区分を保存する画面」ではなく
 * <b>別の画面（OCR の反映）を使ったとき</b>に起きる。区分の保存をいくら描いても再現しない。
 * だから<b>送る形</b>を字面で固定する。</p>
 *
 * <p>2026-10-25 の改版（整块编辑・保存 1 回）で、送る形の組み立ては画面から
 * `utils/customerProfileDraft.ts` へ移った（値の断言は `customerProfileDraft.test.ts`）。
 * ここは「画面が自分で組まずにそこを通る」ことと、組み立ての字面を固定する。</p>
 */

const code = codeOnly(src);
const draftCode = codeOnly(draftSrc);
const fieldsCode = codeOnly(fieldsSrc);

describe('前提: 材料と切り出しが壊れていない', () => {
  it('ソースが読めていて、コメント除去がコードを食っていない', () => {
    expect(sourceMaterialProblems('CustomerDetailModal.tsx', src)).toEqual([]);
    expect(sourceMaterialProblems('customerProfileDraft.ts', draftSrc)).toEqual([]);
    expect(sourceMaterialProblems('CustomerProfileFields.tsx', fieldsSrc)).toEqual([]);
  });

  it('肯定の断言: 顧客区分の保存が実在する（否定断言が空転していない）', () => {
    expect(draftCode).toContain('export function kindPatchOf');
    expect(draftCode).toContain('customerKindUpdate: true');
  });

  it('画面は自分で組まずに buildProfileCommit を通して 1 本で送る', () => {
    const save = sliceAround(code, 'const saveEdit = async', 0, 1200);
    expect(save).toContain('buildProfileCommit(base, cur)');
    expect(save).toContain('customerApi.update(customerId, commit.patch)');
    // 画面に意図フラグの直書きが戻ったら、組み立てが 2 か所に割れている
    expect(code).not.toContain('customerKindUpdate');
    expect(code).not.toContain('profileFieldsUpdate: true');
  });
});

describe('🔴 顧客区分は専用の意図フラグでだけ書く', () => {
  const saveSlice = () => sliceAround(draftCode, 'export function kindPatchOf', 0, 300);

  it('区分を送る呼び出しに `customerKindUpdate` が付いている', () => {
    expect(saveSlice()).toContain('customerKindUpdate: true');
  });

  /**
   * 🔴 これが今日いちばん怖い壊れ方 —— 混ぜた瞬間、
   * <b>OCR を反映するたびに顧客区分が消える</b>のに、エラーもトーストも出ない。
   */
  it('同じ呼び出しに `profileFieldsUpdate` を混ぜない', () => {
    expect(saveSlice()).not.toContain('profileFieldsUpdate');
  });

  /**
   * 逆向きも固定する: 本人情報 5 項目を送る経路へ `customerKind` を足さない。
   * こちらへ足すと「住所を直すたびに区分が上書きされる」になる。
   *
   * <p>⚠️ 2026-09-20 に組み立てが `profileFieldsPatch()` へ移った（5 項目を
   * 型で強制するため）。掴む錨もそちらへ移す —— 古い錨のままだと
   * <b>切り出しが空になり、否定の断言が永久に通る</b>。</p>
   */
  it('本人情報 5 項目の経路に `customerKind` を混ぜない', () => {
    const profileSlice = sliceAround(draftCode, 'export function profilePatchOf', 0, 330);
    expect(profileSlice).not.toContain('customerKind');
    // 陽性対照 —— 切り出しが本当にその経路を掴んでいる（空文字なら下も通ってしまう）
    expect(profileSlice).toContain('profileFieldsPatch({');
    expect(profileSlice).toContain('phone: draft.phone');
  });

  it('「推定に任せる」は null を送る（空文字を送らない）', () => {
    expect(saveSlice()).toContain('customerKindToPayload(');
  });
});

describe('推定と人の判断を見分ける', () => {
  it('判断は純関数から受け取る（JSX に条件を書かない）', () => {
    expect(code).toContain('resolveCustomerKind({');
    expect(code).toContain('stored: detail.customerKind');
    // 法人の目印を画面へ直書きしない（増やすときに 2 か所へ散る）
    expect(code).not.toContain('株式会社');
  });

  /**
   * 🔴 <b>推定は後端の 1 か所から。</b>前端で名前から推定し直すと、同じ客が
   * <b>伝票では法人・小札では未指定</b>になる（2026-09-05 に 3 つ目を書きかけた）。
   */
  it('推定は後端が出したものを使う（名前から推定し直さない）', () => {
    expect(code).toContain('inferred: idDoc.status?.customerCategory');
    expect(code).not.toContain('inferCustomerKind');
  });

  /**
   * 🔴 推定値を `<select>` の value に焼き込むと、次に開いた人には
   * <b>「誰かが選んだ」ように見える</b>。
   */
  it('選択肢に入るのは人が選んだ値だけ', () => {
    const field = sliceAround(fieldsCode, 'export function CustomerKindField', 0, 900);
    expect(field).toContain("view.source === 'chosen'");
    // 編集の下書きは保存済みの値（人が付けた印）からだけ作る —— 推定を下書きへ入れない
    expect(sliceAround(draftCode, 'export function draftFromDetail', 0, 400)).toContain("customerKind: d.customerKind ?? ''");
  });
});
