import { describe, expect, it } from 'vitest';
import slipFormSource from './SlipForm.tsx?raw';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';

/**
 * 「iPad の名前が、選んだ顧客と違う」を<b>言い損ねない</b>ための接線の守り。
 *
 * <p>この 3 つはどれも壊れても<b>例外を出さない</b>——「静かになる」だけなので、
 * 描画テストの無いこの画面では誰も気づけない（2026-09-19 に本番で
 * 受付から伝票の保存まで通してしまった形そのもの）。</p>
 */
describe('食い違いの報せが、黙って消えないための接線', () => {
  const read = slipFormSource.slice(
    slipFormSource.indexOf('const handleCounterSessionRead'),
    slipFormSource.indexOf('const applyCounterPlate'),
  );

  it('受付条の刷新（客がまだ目の前に居る時点）で照合している', () => {
    expect(read).toContain('findCounterNameMismatch');
  });

  it('🔴 照合は「名前の自動記入」より<b>前</b>にある', () => {
    /*
     * `planCounterNameFill` は操作員が既に名前を打っていると null を返し、
     * 呼び出し側はそこで <b>return</b> する —— つまり<b>食い違っている便ほど</b>
     * 早々に関数を抜ける。照合を後ろに置くと、いちばん要る場面でだけ走らない。
     */
    const atCheck = read.indexOf('findCounterNameMismatch');
    const atFill = read.indexOf('planCounterNameFill');
    expect(atCheck).toBeGreaterThan(-1);
    expect(atFill).toBeGreaterThan(-1);
    expect(atCheck).toBeLessThan(atFill);
  });

  it('🔴 一度言ったら黙る印がある（受付条は 1.5 秒ごとに回る）', () => {
    // 印が無いと、操作員が閉じても閉じても客の前で窓が出続ける
    expect(read).toContain('counterMismatchSeenRef');
  });

  it('收下の側にも同じ印を見てから出す経路が在る（途中で言えなかった便の最後の機会）', () => {
    const collected = slipFormSource.slice(
      slipFormSource.indexOf('const handleCounterCollected'),
      slipFormSource.indexOf('const runIdDocAction'),
    );
    expect(collected).toContain('counterMismatchSeenRef');
    expect(collected).toContain('findCounterNameMismatch');
  });

  it('閉じる釦は照合済みを記録せず、選び直しだけが顧客欄へ焦点を戻す', () => {
    const dialog = slipFormSource.slice(
      slipFormSource.indexOf('{nameMismatch && ('),
      slipFormSource.indexOf('{isMobile ? counterStripNode : null}'),
    );
    expect(dialog).toContain('data-testid="counter-mismatch-ok"');
    expect(dialog).toMatch(/onClick=\{\(\) => \{ documentRechooseRef\.current = null; setNameMismatch\(null\); \}\}/);
    expect(dialog).toContain('customerNameRef.current?.focus()');
    expect(dialog).not.toContain('performSave');
    expect(dialog).not.toContain('markVerified');
  });

  it('🔴 弹窗で本単の表示名を一押しで選べる（Q-19）：顧客・保存には触れず customerName だけ', () => {
    const at = slipFormSource.indexOf('counter-mismatch-use-declared');
    expect(at).toBeGreaterThan(-1);
    const btn = slipFormSource.slice(at - 420, at);
    expect(btn).toContain("updateField(tabId, 'customerName', nameMismatch.declared)");
    expect(btn).not.toContain('performSave');
    expect(btn).not.toContain('selectCustomer');
    expect(slipFormSource).toContain("t('counterMismatch.useChosenName', { name: nameMismatch.chosen })");
    for (const pack of [jaJP, zhCN, enUS]) {
      expect(pack['counterMismatch.useChosenName']).toContain('{name}');
      expect(pack['counterMismatch.useDeclaredName']).toContain('{name}');
    }
  });

  it('三言語の主釦は「確認済み」と偽らず、選択中の顧客を保つと示す', () => {
    expect(jaJP['counterMismatch.ok']).toContain('変更しない');
    expect(zhCN['counterMismatch.ok']).toContain('保持所选客户');
    expect(enUS['counterMismatch.ok']).toContain('keep selected customer');
  });
});
