import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { candView } from './candRow';

const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
const api = readFileSync(resolve(__dirname, 'api.ts'), 'utf8');
const rule = (sel: string) => { const i = css.indexOf(`${sel}{`); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };

describe('候補の行＝Web の行＋分かる材料（大王 11-19「照草稿全改」・草稿 LMK4hXtT ④）', () => {
  it('いつもの品目・地区・車牌を副行に', () => {
    const v = candView({ id: 1, name: '見本 一郎', usualProduct: '上雑品', region: '足立', plateNo: '1234', plateRegion: '足立', plateClass: '400', plateKana: 'あ' }, { local: false, typedPlate: '1234' });
    expect(v.name).toBe('見本 一郎 様');
    expect(v.sub).toEqual(['いつも 上雑品', '足立', '足立 400 あ 1234']);
  });
  it('目印: 売り先・旧名で一致・この車号で切った日・証件の控えなし', () => {
    const v = candView({ id: 1, name: 'A', isSalesPartner: true, matchedFormerIdentity: true, formerName: '旧商事', slipPlateLastUsedAt: '2026-11-03', plateNo: '9999', idDocumentCopied: false }, { local: false, typedPlate: '1234' });
    expect(v.chips.map((c) => c.t)).toEqual(['売', '旧：旧商事', '最近 11/3 にこの車号で取引']);
    const w = candView({ id: 2, name: 'B', idDocumentCopied: false }, { local: false, typedPlate: '' });
    expect(w.chips.map((c) => c.t)).toEqual(['証件 未']);
  });
  it('実績: 累計と回数・無ければ 12 か月・項目が来ない経路では黙る（「取引なし」と言わない）', () => {
    expect(candView({ id: 1, name: 'A', totalTransactions: 12, totalAmount: 345600, lastTransactionAt: '2026-11-02T10:00:00' }, { local: false, typedPlate: '' }).stat)
      .toEqual(['¥345,600', '12回 最終 11/2']);
    expect(candView({ id: 1, name: 'A', totalTransactions: 0, visitCount12m: 5, lastVisitAt: '2026-10-09T09:00:00' }, { local: false, typedPlate: '' }).stat)
      .toEqual(['年5回 最終 10/9']);
    expect(candView({ id: 1, name: 'A', totalTransactions: 0, visitCount12m: 0 }, { local: false, typedPlate: '' }).stat).toEqual(['取引なし']);
    expect(candView({ id: 1, name: 'A' }, { local: true, typedPlate: '' }).stat).toEqual([]);
    expect(candView({ id: 1, name: 'A' }, { local: true, typedPlate: '' }).sub).toEqual(['手元の名簿から']);
  });
  it('見た目: 名前 18/700・副行 13px・光った行は左 3px の青', () => {
    expect(rule('.cand b.cand-nm')).toMatch(/font-size:18px/);
    expect(rule('.cand b.cand-nm')).toMatch(/font-weight:700/);
    expect(rule('.cand .cand-sub')).toMatch(/font-size:13px/);
    expect(rule('.cand.hl')).toMatch(/box-shadow:inset 3px 0 0 var\(--blue\)/);
    expect(dlg).toMatch(/candView\(/);
  });
  it('車号の候補も開単の口（裁定 107: 証件画像の無い個人は後端が外す）', () => {
    expect(api).toMatch(/by-plate-exact\?plateNo=\$\{encodeURIComponent\(plateNo\)\}&slipCandidates=true/);
  });
});
