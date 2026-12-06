import { describe, it, expect } from 'vitest';
// ?raw は .tsx では中身が返る（.css は vitest で空文字になり、否定断言が空振りする）。
// 下の「前提」describe がそれを毎回確かめる。
import plateCardSrc from '../components/PlateCard.tsx?raw';
import kanaPickerSrc from '../components/KanaPicker.tsx?raw';
import transactionHistorySrc from '../pages/TransactionHistory.tsx?raw';
import customerManagementSrc from '../pages/CustomerManagement.tsx?raw';
import customerDetailModalSrc from '../components/CustomerDetailModal.tsx?raw';
// 顧客詳細の書き込みは 2026-10-25 の整块编辑から下書き→1 本の PUT へ（組み立てはこちら）
import customerProfileDraftSrc from './customerProfileDraft.ts?raw';
import { PLATE_SLOT_GHOST, PLATE_GHOST_BOX, PLATE_GHOST_TEXT } from './plateFace';

describe('前提: 断言の材料が空でない', () => {
  it.each([
    ['PlateCard.tsx', () => plateCardSrc],
    ['KanaPicker.tsx', () => kanaPickerSrc],
    ['TransactionHistory.tsx', () => transactionHistorySrc],
    ['CustomerManagement.tsx', () => customerManagementSrc],
    ['CustomerDetailModal.tsx', () => customerDetailModalSrc],
    ['customerProfileDraft.ts', () => customerProfileDraftSrc],
  ])('%s の ?raw が中身を持っている', (_name, get) => {
    expect(get().length).toBeGreaterThan(1000);
  });
});

describe('空欄は「押せる枠」として名乗る（大王 2026-08-15）', () => {
  // 灰色の「—」1 文字に戻ると、分類番号は在るのに無いように見える状態へ逆戻りする
  it('編集できる 3 枠が ghost を受け取っている', () => {
    const ghostProps = plateCardSrc.match(/ghost=\{shouldShowPlateGhost\(/g) || [];
    expect(ghostProps.length).toBe(3); // region / plateClass / plateNo
  });

  // 1 枠だけ守ると、残り 3 枠は「空値の見せ方を統一する」名目で「—」へ戻される
  it('4 枠すべてが例示を PLATE_SLOT_GHOST から取る', () => {
    expect(plateCardSrc).toContain('placeholder={PLATE_SLOT_GHOST.plateClass}');
    expect(plateCardSrc).toContain('placeholder={PLATE_SLOT_GHOST.plateNo}');
    expect(plateCardSrc).toContain('placeholder={PLATE_SLOT_GHOST.plateKana}');
    expect(plateCardSrc).toContain('PLATE_SLOT_GHOST.region');
  });

  // editable にリテラル true を渡すと、この引数は本番で一度も効かない。
  // 「読み取り専用には点線を出さない」という約束が純関数側で死ぬ
  it('ghost の判定に実際の editable を渡している（true 決め打ちでない）', () => {
    expect(plateCardSrc).not.toContain('shouldShowPlateGhost(true');
    expect(plateCardSrc).toContain('shouldShowPlateGhost(editable');
  });

  // 点線の見た目そのものは文字列定数なので、空にしても JSX の形は変わらない
  it('ゴーストの見た目が空文字に痩せていない', () => {
    expect(PLATE_GHOST_BOX).toContain('border-dashed');
    expect(PLATE_GHOST_BOX.length).toBeGreaterThan(40);
    expect(PLATE_GHOST_TEXT.length).toBeGreaterThan(10);
    for (const [slot, hint] of Object.entries(PLATE_SLOT_GHOST)) {
      expect(hint.trim(), `${slot}`).not.toBe('');
    }
  });

  it('かなも同じ系統に揃える — ここだけ枠付きだったのが誤解の元', () => {
    expect(plateCardSrc).toContain('variant="plate"');
    expect(kanaPickerSrc).toContain("variant = 'boxed'"); // 既定は従来のまま＝他画面は不変
  });
});

describe('地名は 2 列へ書く（書いた列と読む列が違っていた）', () => {
  it('取引履歴の保存が 2 列書きを通る', () => {
    expect(transactionHistorySrc).toContain('platePatch(field, value)');
    // 片方だけ書く古い形が残っていないこと
    expect(transactionHistorySrc).not.toContain('payload.region = value');
  });

  // payload だけ直して画面の state を片列のままにすると、
  // 「保存しました」の後もカードが古い地名を出す（この修正の原症状）
  it('取引履歴は画面の state も同じ patch で更新する（片列だけ直すと表示が戻る）', () => {
    expect(transactionHistorySrc).toContain('{ ...prev, ...payload }');
  });

  // value || undefined に戻すと「クリアしました」と言いながら DB が変わらない状態へ逆戻り
  it.each([
    ['TransactionHistory.tsx', () => transactionHistorySrc, 'platePatch(field, value)'],
    ['customerProfileDraft.ts', () => customerProfileDraftSrc, 'platePatch(f, draft[f].trim())'],
  ])('%s は空文字を落とさず platePatch で組む', (_name, get, call) => {
    expect(get()).toContain(call);
    expect(get()).not.toMatch(/payload\.plate\w+ = value \|\| undefined/);
  });

  it('顧客管理の一覧も読み口を揃える（地名が空に見えると、消えても気づけない）', () => {
    expect(customerManagementSrc).toContain('region={readPlateRegion(shown)}');
    expect(customerManagementSrc).not.toContain("region={c.region || ''}");
  });

  it('顧客詳細モーダルも 2 列書き', () => {
    expect(customerProfileDraftSrc).toContain('platePatch(f, draft[f].trim())');
    // 画面は自分で組まずに下書きの組み立てを通る
    expect(customerDetailModalSrc).toContain('buildProfileCommit(base, cur)');
    expect(customerDetailModalSrc).not.toContain("if (field === 'region') payload.region = value;");
  });

  it('顧客管理の編集モーダルも 2 列書き・種は読み口と同じ', () => {
    expect(customerManagementSrc).toContain("...plateRegionUpdate(formData.region || '')");
    expect(customerManagementSrc).toContain('region: readPlateRegion(customer),');
    expect(customerManagementSrc).not.toContain('region: customer.region,');
  });

  // 2 列書きの前提は「表示は plateRegion 優先」。この順が崩れると
  // 読み・種・書きの三点が噛み合わなくなる
  // ⚠️ 2026-09-17 に `CashManagementPage.tsx` をこの一覧から外した。**守りを緩めたのではなく、
  // 守る対象が消えた** —— 車牌を表示していたのは出納帳の明細ダイアログ
  // （`ledgerDetailSlip.plateRegion || ledgerDetailSlip.region`）で、これは 2026-09-02 に
  // ルートから外れた `CashManagementPage` 本体の中にあり、同日その死んだ側ごと削除した。
  // 顧客詳細の従来の fallback はここで保護する。
  // 2026-10-01: 候補は正式四項目と旧地名の確認待ちを別表示するため、fallback を要求しない。
  // 候補の契約は CustomerSearchDropdown.render.test.tsx の実コンポーネントで検証する:
  // 完全/各空欄/未取得/旧region/0。誤った旧region fallback の変異で実際に赤となる。
  it.each([
    ['CustomerDetailModal.tsx', () => customerDetailModalSrc],
  ])('%s の表示が plateRegion を先に読む', (_name, get) => {
    const src = get();
    // 「1 箇所でも正しい順があれば合格」だと、複数ある表示式の一部を逆にしても通ってしまう。
    // 逆順が **1 つも無い** ことを断言する（この形は変異テストで実際に空振りした）
    expect(src).toMatch(/\.plateRegion \|\|[^|]*\.region\b/);
    expect(src).not.toMatch(/\.region \|\|[^|]*\.plateRegion\b/);
  });

  it('顧客管理のインライン車牌保存も同じ経路', () => {
    expect(customerManagementSrc).toContain('...plateRegionUpdate(draft.region)');
    expect(customerManagementSrc).not.toContain('region: draft.region,');
  });

  // 2 列とも書く画面は、種も 2 列を見て作らないと地名を空文字で潰す。
  // 書きだけ直して読みを直さなかったため、査読でここを突かれた
  it('種も読み口と同じ関数を通る（片方だけ直すと地名が消える）', () => {
    expect(customerManagementSrc).toContain('region: readPlateRegion(c),');
    expect(customerManagementSrc).not.toContain("region: c.region || '',");
  });
});
