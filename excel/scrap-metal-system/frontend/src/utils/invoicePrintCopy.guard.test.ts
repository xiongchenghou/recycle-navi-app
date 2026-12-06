import { describe, it, expect } from 'vitest';
import { jaJP } from '../i18n/locales/ja-JP';
import { enUS } from '../i18n/locales/en-US';
import { zhCN } from '../i18n/locales/zh-CN';
import customerManagementSrc from '../pages/CustomerManagement.tsx?raw';
import { codeOnly } from './testing/sourceGuards';

/**
 * 「登録番号は伝票に印刷されない」と<b>逆の約束</b>を画面に出していないか。
 *
 * <p>2026-09-03 の終審で実際に見つかった: 大王の裁定で仕入伝票に印字するように
 * したのに、伝票入力画面の説明文が3言語とも「この番号は伝票には印刷されません」の
 * ままだった。しかも<b>その紙を作る画面</b>の、番号を打つ欄の真下に出ていた。</p>
 *
 * <p>この形は既存の全テストが緑のまま通る —— 文案は誰も断言していないので、
 * 実装を直しても文案だけが古い約束を語り続ける。だから字面で釘を打つ。</p>
 */

const NEGATIVE_CLAIMS: ReadonlyArray<[string, RegExp]> = [
  ['ja-JP', /印刷されません|印字されません|載りません/],
  ['en-US', /not\s+printed|never\s+printed|isn't\s+printed/i],
  ['zh-CN', /不会印|不印在|不会打印/],
];

describe('登録番号の印字についての説明文', () => {
  it('前提: printHint キーが3言語とも実在する（断言が空振りしていない）', () => {
    for (const [name, dict] of [['ja-JP', jaJP], ['en-US', enUS], ['zh-CN', zhCN]] as const) {
      expect(dict['slip.invoice.printHint'], name).toBeTruthy();
    }
  });

  it.each([['ja-JP', jaJP], ['en-US', enUS], ['zh-CN', zhCN]] as const)(
    '%s: 「印刷されない」とは言っていない', (name, dict) => {
      const hint = String(dict['slip.invoice.printHint']);
      const pattern = NEGATIVE_CLAIMS.find(([n]) => n === name)![1];
      expect(hint, `${name} の printHint が印字を否定している: ${hint}`).not.toMatch(pattern);
    });

  it('顧客管理の翻訳済み説明文も印字を明示し、入力欄からそのキーを使う', () => {
    const code = codeOnly(customerManagementSrc);
    const at = code.indexOf('customer-management-invoice');
    expect(at).toBeGreaterThan(0);
    const block = code.slice(at, at + 2500);
    expect(block).toContain("t('customerManagement.field.invoice')");
    expect(block).toContain("t('customerManagement.invoice.printNote')");
    expect(jaJP['customerManagement.field.invoice']).toContain('登録番号');
    expect(jaJP['customerManagement.invoice.printNote']).toContain('印刷されます');
    for (const [name, dict] of [['ja-JP', jaJP], ['en-US', enUS], ['zh-CN', zhCN]] as const) {
      const hint = String(dict['customerManagement.invoice.printNote']);
      const pattern = NEGATIVE_CLAIMS.find(([n]) => n === name)![1];
      expect(hint, `${name} の顧客管理説明が印字を否定している：${hint}`).not.toMatch(pattern);
    }
  });

  // 陽性対照 — 上の走査が本当に否定形を捕まえることを、同じ正規表現で確かめる。
  it('陽性対照: 旧文案はこの走査で捕まる', () => {
    const old = {
      'ja-JP': 'この番号は伝票には印刷されません（顧客情報として保存されます）',
      'en-US': 'This number is not printed on the slip (it is saved to the customer record only)',
      'zh-CN': '该编号不会印在票据上（仅保存在客户信息中）',
    };
    for (const [name, pattern] of NEGATIVE_CLAIMS) {
      expect(old[name as keyof typeof old], name).toMatch(pattern);
    }
  });
});
