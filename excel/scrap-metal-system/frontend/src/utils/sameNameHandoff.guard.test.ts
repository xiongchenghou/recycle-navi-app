import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import { handoffNeedsSameNameCheck, sameNameLookupKey } from './sameNameCheck';

/**
 * 🔴 2026-11-13 本番: 既存の法人（株式会社飯田解体）を選ばずに名前だけ打って「OCR へ渡す」を押し、
 * iPad で運転手が新しい個人として作られ、伝票が 2 枚できた。同名・登録番号の確認は保存時にしか無かった。
 * 渡す前にも同じ確認（sameNameClear）を通すことを固定する。
 */
describe('OCR へ渡す前の同名・登録番号の確認', () => {
  it('客を選んでいない時だけ聞く・自動の再送では聞かない', () => {
    expect(handoffNeedsSameNameCheck({ customerId: null }, false)).toBe(true);
    expect(handoffNeedsSameNameCheck({ customerId: 46460 }, false)).toBe(false);
    expect(handoffNeedsSameNameCheck({ customerId: null }, true)).toBe(false);
    expect(handoffNeedsSameNameCheck(null, false)).toBe(false);
  });

  it('渡す前は車号が空でも名前で探す（車号なしの受付も新しいお客様の道へ行くため）・保存時は従来どおり車号が要る', () => {
    const tab = { customerId: null, customerName: '株式会社飯田解体', plateNo: '' };
    expect(sameNameLookupKey(tab, { counterActive: false, decidedKey: null, requirePlate: false })).toBe('飯田解体');
    expect(sameNameLookupKey(tab, { counterActive: false, decidedKey: null })).toBeNull();
    expect(slipFormSrc).toMatch(/sameNameLookupKey\(current, \{ counterActive, decidedKey: sameNameDecidedRef\.current, requirePlate: purpose === 'save' \}\)/);
  });

  it('startCounterSession は送り先の確認より前に sameNameClear を通し、「新しいお客様」以外は止まる', () => {
    const start = slipFormSrc.indexOf('const startCounterSession = useCallback(');
    expect(start).toBeGreaterThan(-1);
    const body = slipFormSrc.slice(start, slipFormSrc.indexOf('}, [', start));
    const gate = body.indexOf('handoffNeedsSameNameCheck(');
    const ask = body.indexOf("sameNameClearRef.current?.(");
    const dispatch = body.indexOf('ensureDispatchReady()');
    expect(gate, '判断を通っていない').toBeGreaterThan(-1);
    expect(ask, 'sameNameClear を呼んでいない').toBeGreaterThan(gate);
    expect(ask, '送り先の確認より前に聞く').toBeLessThan(dispatch);
    expect(body).toMatch(/!== 'new'\) return;/);
  });

  it('渡す途中で開いた窓は、保存の言葉を言わない（「新しく登録」は渡し直し・戻るは保存の一言を出さない）', () => {
    expect(slipFormSrc).toMatch(/if \(purpose === 'handoff'\) void startCounterSessionRef\.current\?\.\(\); else void handleManualSave\(\);/);
    expect(slipFormSrc).toMatch(/sameNameAsk\.purpose === 'save'\) toast\.info\(t\('slip\.sameName\.notSaved'\)\)/);
  });
});
