import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { loginCodeKey, pickerLoginCode } from './pickerSession';
import { productSelectorPrefsKey } from '../../frontend/src/utils/productSelectorPrefs';

// Web の選品窓は本機設定（並び・3 枠の写し）を loginCode 優先の鍵で持つ（productSelectorPrefs.ts:185）。
// 加載項が login() に loginCode を渡さないと、在線では /auth/me が補って「xlop2」、断網では補えず「id5」になり、
// 断網のとき並びとテンプレートの枠が消える（11-18 真 Excel で発見）。
describe('選品窓へ loginCode を渡す（断網でも在線と同じ鍵）', () => {
  it('面板が送ってきた loginCode を使う', () => {
    expect(pickerLoginCode(' xlop2 ', null)).toBe('xlop2');
    expect(pickerLoginCode('xlop2', 'other')).toBe('xlop2');
  });
  it('送ってこない（前の版で保存した session）ときは、選品窓が前に覚えた値。どちらも無ければ null', () => {
    expect(pickerLoginCode(undefined, 'xlop2')).toBe('xlop2');
    expect(pickerLoginCode('  ', null)).toBeNull();
    expect(pickerLoginCode(undefined, null)).toBeNull();
  });
  it('断網でも在線（/auth/me が補った後）と同じ鍵になる', () => {
    expect(productSelectorPrefsKey(pickerLoginCode(undefined, 'xlop2'), 5)).toBe(productSelectorPrefsKey('xlop2', 5));
    expect(productSelectorPrefsKey(pickerLoginCode('xlop2', null), 5)).toBe(productSelectorPrefsKey('xlop2', 5));
  });
  it('覚える場所は auth_operator ではない（auth_operator は iframe のメモリだけで、大窓を開き直すと消える）', () => {
    expect(loginCodeKey(5)).toBe('xl.loginCode.5');
    const ps = fs.readFileSync(path.resolve(__dirname, 'pickerStorage.ts'), 'utf8');
    expect(ps).toMatch(/MEM = new Set\(\['auth_token', 'auth_operator'\]\)/);
    expect(ps).not.toMatch(/xl\.loginCode/);
  });
  it('配線: 面板は入力した ID を session に入れ、大窓は選品窓へ渡し、選品窓は覚えた値も見て login() に渡す', () => {
    const rd = (f: string) => fs.readFileSync(path.resolve(__dirname, f), 'utf8');
    expect(rd('main.ts')).toMatch(/loginCode:\s*code\.trim\(\)/);
    expect((rd('dialog.ts').match(/pickerMsg\('session', \{[^}]*loginCode: session\.loginCode/g) ?? []).length).toBe(2);
    const pm = rd('picker/main.tsx');
    expect(pm).toMatch(/login\(m\.token, m\.operatorId, m\.operatorName, m\.role, false, pickerLoginCode\(m\.loginCode, localStorage\.getItem\(loginCodeKey\(m\.operatorId\)\)\)\)/);
    expect(pm).toMatch(/useAuthStore\.subscribe\([^\n]*localStorage\.setItem\(loginCodeKey\(st\.operatorId\), st\.loginCode\)/);
  });
});
