import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { printView, KEPT_PRINT_NOTE } from './printView';
import type { Draft } from './model';

/* B1（統括 11-18 承認の棚卸し §5）: 「印刷は成功しましたか？」は Web の PrintResultDialog そのもの。
   加载项は見た目を持たず、中身（印刷済・台帳への書き込み・二重押し）だけを持つ */
const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
const html = readFileSync(resolve(__dirname, '../dialog.html'), 'utf8');
const frame = readFileSync(resolve(__dirname, 'picker/main.tsx'), 'utf8');
const bridge = readFileSync(resolve(__dirname, 'pickerBridge.ts'), 'utf8');
const fn = (src: string, name: string) => { const i = src.indexOf(`function ${name}(`); return src.slice(i, src.indexOf('\n}\n', i)); };

const base = (p: Partial<Draft> = {}): Draft => ({
  clientId: 'c1', slipType: 'PURCHASE', paymentMethod: 'CASH', customerName: '実測一郎', plateNo: '', lines: [], ...p,
} as Draft);
const saved = (total: number, tax = 0, sheets = 1) => ({ id: 1, version: 0, totalAmount: total, taxAmount: tax, totalNetWeight: 0, mismatch: [], sheets: Array.from({ length: sheets }, (_, i) => ({ id: i + 1, slipNo: 100 + i })) });

describe('印刷の確認に渡す中身（printView）', () => {
  it('保存済の買取: 番号・客・合計をそのまま（印紙の計算は Web の組件がする）', () => {
    const v = printView(base({ slipNo: 38852, saved: saved(52000) }), { kept: false, busy: false, status: '' });
    expect(v).toMatchObject({ slipType: 'PURCHASE', slipStatus: 'SAVED', slipNo: 38852, customerName: '実測一郎', paymentMethod: 'CASH', totalAmount: 52000, saleBreakdown: null, kept: false });
  });
  it('販売 1 枚は税抜・消費税の内訳を出す。続き伝票（束）は出さない（Web と同じ）', () => {
    expect(printView(base({ slipType: 'SALE', saved: saved(11000, 1000) }), { kept: false, busy: false, status: '' }).saleBreakdown).toEqual({ subtotal: 10000, tax: 1000 });
    expect(printView(base({ slipType: 'SALE', saved: saved(22000, 2000, 2) }), { kept: false, busy: false, status: '' }).saleBreakdown).toBeNull();
  });
  it('断網で台帳に残した伝票: 仮番を出し、紙は Excel の印刷シートからと言う', () => {
    const v = printView(base({ provisionalNo: '仮-R2C2A9-01', lines: [] }), { kept: true, busy: false, status: '' });
    expect(v.slipNo).toBe('仮-R2C2A9-01');
    expect(v.slipStatus).toBeNull();
    expect(v.status).toBe(KEPT_PRINT_NOTE);
  });
  it('処理中・失敗の一言は状態行に出す（黙らない）', () => {
    expect(printView(base({ saved: saved(100) }), { kept: false, busy: true, status: '印刷済にしています…' }).status).toBe('印刷済にしています…');
  });
});

describe('窓は Web の組件そのもの（写しを持たない）', () => {
  it('iframe の中で @/components/PrintResultDialog を描く', () => {
    expect(frame).toMatch(/import PrintResultDialog from '@\/components\/PrintResultDialog'/);
    expect(frame).toMatch(/<PrintResultDialog/);
  });
  it('便りに print（中身）・printClose・printAct（success/retry/skip/close）がある', () => {
    expect(bridge).toMatch(/t: 'print'; view: PrintView/);
    expect(bridge).toMatch(/t: 'printClose'/);
    expect(bridge).toMatch(/t: 'printAct'; act: 'success' \| 'retry' \| 'skip' \| 'close'/);
  });
  it('大窓に自前の確認の箱（#pr）は無い', () => {
    expect(html).not.toMatch(/id="pr"/);
    expect(ts).not.toMatch(/\$\('pr-/);
  });
  it('開くのは webPicker.print、閉じるのは webPicker.closePrint', () => {
    expect(fn(ts, 'openPrintConfirm')).toMatch(/webPicker\.print\(/);
    expect(fn(ts, 'closePrintConfirm')).toMatch(/webPicker\.closePrint\(\)/);
  });
  it('押した釦は大窓の今までの処理へ（印刷成功→printOk・再印刷→printNow・閉じる→printSkip）', () => {
    expect(ts).toMatch(/m\.t === 'printAct'[\s\S]{0,400}success[\s\S]{0,80}printOk\(\)[\s\S]{0,200}retry[\s\S]{0,80}printNow\(\)[\s\S]{0,200}skip[\s\S]{0,80}printSkip\(\)/);
  });
  it('印刷済にできなかったら窓を閉じず状態行で言う', () => {
    expect(fn(ts, 'printOk')).toMatch(/catch[\s\S]*印刷済にできませんでした[\s\S]*showPrint\(/);
  });
  it('二重押しは大窓が止める（busy の間の印刷成功は無視）', () => {
    expect(fn(ts, 'printOk')).toMatch(/if \(pr\.busy\) return;/);
  });
  it('iframe の中: Esc は閉じる（何も送らない）・⌘P/Ctrl+P は再印刷（iframe 自身を印刷させない）', () => {
    expect(frame).toMatch(/const act = \(a: [^)]*\) => post\(pickerMsg\('printAct', \{ act: a \}\)\)/);
    expect(frame).toMatch(/'Escape'\) \{ e\.preventDefault\(\); act\('close'\)/);
    expect(frame).toMatch(/\(e\.metaKey \|\| e\.ctrlKey\) && e\.key\.toLowerCase\(\) === 'p'\) \{ e\.preventDefault\(\); act\('retry'\)/);
  });
});
