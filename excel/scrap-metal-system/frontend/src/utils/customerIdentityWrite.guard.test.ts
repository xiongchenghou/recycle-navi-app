import { describe, it, expect } from 'vitest';
import dropdownSrc from '../components/CustomerSearchDropdown.tsx?raw';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 候補行から顧客の名前・車号を直す配線の守衛（大王裁定 2026-09-16 Q1〜Q3・草図 S1〜S6）。
 *
 * <p>描画テストは「動くこと」を見るが、次の 3 つは<b>形</b>の問題で、動いたまま静かに壊れる:
 * ① 車号の PUT に name が乗る（後端が改名と見なして人が直した読みを機械読みへ戻す）
 * ② 主档の車号を tab へ書き戻す経路が、人が車号欄を打ち替えたときの「別人に替えた」処理
 *    （customerDetachFields）を呼んで顧客を外す
 * ③ 〔10-26 で反転〕09-16 は「車号欄は打った番号で探すので食い違わない」として車号側の候補へ打った車号を渡さなかった。
 *    10-12（767174242）から車号欄も<b>伝票で使った車号</b>で档案の車号と違う客を引くので、渡さないと
 *    10-13 の「この車号の伝票の詳細で埋める」に入らず車牌詳細が空になる（大王 2026-10-26・本番 110 人）。今は両方の候補へ渡す</p>
 *
 * <p>`fs` は使えない（`@types/node` が無く `tsc -b` が落ちる）。`?raw` で読む。
 * コメントを落としてから見る — 禁止形はコメントにそのまま書いてあるため。</p>
 */
const dropdown = codeOnly(dropdownSrc);
const slipForm = codeOnly(slipFormSrc);

describe('前提: 材料とコメント除去が壊れていない', () => {
  it('両ファイルが読めていて、狙いの構造が実在する', () => {
    expect(sourceMaterialProblems('CustomerSearchDropdown.tsx', dropdownSrc)).toEqual([]);
    expect(sourceMaterialProblems('SlipForm.tsx', slipFormSrc)).toEqual([]);
    expect(dropdown).toContain('updateMasterPlate');  // 10-12 から三択は無く、通知の「登録を変える」だけが車号を書く
    expect(slipForm).toContain('const handleCustomerUpdated');
  });
});

describe('① 車号の書き込みは name を載せない', () => {
  it('通知の「登録を変える」（旧・換車の三択「更新」）は plateNo だけを送る', () => {
    expect(dropdown).toContain('customerApi.update(c.id, { plateNo: typed })');
  });

  it('鉛筆パネルの本文は純関数 identityPayloads が組み、JSX で name と plateNo を 1 つの PUT に混ぜない', () => {
    expect(dropdown).toContain('identityPayloads(base, editIdentityRef.current)');
    expect(dropdown).not.toMatch(/customerApi\.update\([^)]*\{[^}]*\bname:[^}]*plateNo:/);
    expect(dropdown).not.toMatch(/customerApi\.update\([^)]*\{[^}]*plateNo:[^}]*\bname:/);
  });
});

describe('② プログラムからの車号回写は顧客を外さない', () => {
  it('customerDetachFields() を呼ぶのは人の入力ハンドラ 3 つだけ', () => {
    // 新規顧客へ切替 / 顧客名打替 / 「別の人」（操作員が自動認定を取り消した・Q-20261008-01）。
    // 車号打替は外した（大王 2026-11-06 問答卡: 客は残し、この伝票の車号だけ直す）。
    // 増えたら「別人に替えた」の意味が広がっている
    expect(slipForm.match(/customerDetachFields\(\)/g) ?? []).toHaveLength(3);
    const plate = slipForm.indexOf('const handlePlateNoChange');
    expect(plate).toBeGreaterThan(0);
    expect(slipForm.slice(plate, slipForm.indexOf('};', plate))).not.toContain('customerDetachFields');
    const at = slipForm.indexOf('const undoAutoRecognition = async');
    expect(at).toBeGreaterThan(0);
    expect(slipForm.slice(at, slipForm.indexOf('const customerDetachFields', at))).toContain('customerDetachFields()');
  });

  it('handleCustomerUpdated は主档の新しい車号を tab へ戻し、detach を経由しない', () => {
    const at = slipForm.indexOf('const handleCustomerUpdated');
    expect(at).toBeGreaterThan(0);
    const block = slipForm.slice(at, at + 1500);
    expect(block).toContain('plateNo: updated.plateNo');
    expect(block).not.toContain('customerDetachFields');
  });
});

describe('③ 打った車号は車号欄・顧客名欄の両方の候補へ渡す（10-26・下拉ごとの判定は SlipForm.plateDropdownTypedPlate.guard.test.ts）', () => {
  it('typedPlateNo={tab.plateNo} は 2 箇所（車号の候補・顧客名の候補）', () => {
    expect(slipForm.match(/typedPlateNo=\{tab\.plateNo\}/g) ?? []).toHaveLength(2);
  });
});
