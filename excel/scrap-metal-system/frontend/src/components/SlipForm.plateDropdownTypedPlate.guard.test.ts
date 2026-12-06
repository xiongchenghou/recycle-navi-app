import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 車号欄・顧客名欄の候補は、どちらも打った車号（typedPlateNo）を受け取る（大王 2026-10-26）。
 *
 * <p>車号欄の候補だけ渡していなかったため、档案と違う車号で伝票を切ったことがある客（本番 110 人・132 組）を
 * 車号欄から選ぶと、10-13 の「この車号の伝票の地名・分類番号・かなで埋める」に入らず車牌詳細が空のままだった。
 * 判断の本体は {@code CustomerSearchDropdown.chooseCustomer}（描画テストあり）。ここは接線だけを数える。</p>
 */
const CODE = codeOnly(SlipFormSource);

/** `<CustomerSearchDropdown` から閉じ `/>` までの props 部分を、出てくる順に返す */
function dropdownBlocks(code: string): string[] {
  const out: string[] = [];
  let i = code.indexOf('<CustomerSearchDropdown');
  while (i >= 0) {
    const end = code.indexOf('/>', code.indexOf('onExitTop', i));
    out.push(code.slice(i, end));
    i = code.indexOf('<CustomerSearchDropdown', end);
  }
  return out;
}

describe('候補の下拉へ打った車号を渡す（SlipForm の接線）', () => {
  const blocks = dropdownBlocks(CODE);

  it('材料が空でない：下拉は車号欄と顧客名欄の 2 つ', () => {
    expect(CODE.length).toBeGreaterThan(10000);
    expect(blocks).toHaveLength(2);
    expect(blocks.filter(b => b.includes('ref={plateDropdownRef}'))).toHaveLength(1);
    expect(blocks.filter(b => b.includes('ref={nameDropdownRef}'))).toHaveLength(1);
  });

  it('どちらの下拉も typedPlateNo={tab.plateNo} を受け取る', () => {
    for (const b of blocks) expect(b).toContain('typedPlateNo={tab.plateNo}');
  });
});
