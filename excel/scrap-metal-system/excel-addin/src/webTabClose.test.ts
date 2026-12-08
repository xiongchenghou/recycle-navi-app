import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tabCloseView } from './tabCloseView';
import { emptyLine, newDraft, type Draft } from './model';

/* B2（統括 11-18 承認の棚卸し §5）: 標签の × で聞く箱は Web の TabCloseDialog そのもの。
   加载项は「閉じる／戻る」の中身（大秤の読みを返す・標签を外す）だけを持つ */
const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
const html = readFileSync(resolve(__dirname, '../dialog.html'), 'utf8');
const frame = readFileSync(resolve(__dirname, 'picker/main.tsx'), 'utf8');
const bridge = readFileSync(resolve(__dirname, 'pickerBridge.ts'), 'utf8');
const fn = (src: string, name: string) => { const i = src.indexOf(`function ${name}(`); return src.slice(i, src.indexOf('\n}\n', i)); };

const full = (p: Partial<Draft> = {}): Draft => ({
  ...newDraft('cid-tc'), customerName: '実測一郎', plateNo: '7701',
  lines: [{ ...emptyLine(), productName: '銅A', productId: 1, gross: 30, unitPrice: 2070 }, emptyLine()], ...p,
});

describe('閉じる箱に渡す標签（tabCloseView → Web の SlipTabState の形）', () => {
  it('車号・名前・行（文字の数字）・合計をそのまま渡す。空の行は渡さない', () => {
    const v = tabCloseView(full());
    expect(v).toMatchObject({ id: 'cid-tc', plateNo: '7701', customerName: '実測一郎', totalAmount: 62100, isDirty: true });
    expect(v.items).toEqual([expect.objectContaining({ productName: '銅A', grossWeight: '30', emptyWeight: '', unitPrice: '2070', amount: '62100', clientItemKey: '' })]);
  });
  it('加载项にはサーバーの下書きが無い → 「下書き可」と言わせない（savedSlipId を必ず持たせる）', () => {
    expect(tabCloseView(full()).savedSlipId).toBeTruthy();
    expect(tabCloseView(newDraft('x')).savedSlipId).toBeTruthy();
  });
  it('保存済の伝票を直している標签は「保存済みの伝票に未保存の修正」（Web と同じ札）', () => {
    expect(tabCloseView(full({ edit: { slipNo: 38854, baseVersion: 1, date: '2026-11-18' } })).slipStatus).toBe('SAVED');
    expect(tabCloseView(full()).slipStatus).toBeNull();
  });
});

describe('画面: 自前の #dc 箱は無く、Web の TabCloseDialog を出す', () => {
  it('iframe が TabCloseDialog を描く（1 枚・下書きと保存の釦は渡さない）', () => {
    expect(frame).toMatch(/import TabCloseDialog from '@\/components\/TabCloseDialog'/);
    expect(frame).toMatch(/<TabCloseDialog[\s\S]*?onConfirmClose[\s\S]*?onCancel/);
    expect(frame).not.toMatch(/onDraftAndClose=/);
  });
  it('便り: tabClose（中身）・tabCloseAct（close / cancel）', () => {
    expect(bridge).toMatch(/t: 'tabClose'; tab: TabCloseTab/);
    expect(bridge).toMatch(/t: 'tabCloseAct'; act: 'close' \| 'cancel'/);
  });
  it('dialog.html に #dc は無く、dialog.ts も触らない', () => {
    expect(html).not.toMatch(/id="dc"/);
    expect(ts).not.toMatch(/\$\('dc/);
  });
  it('askDiscard: 消えるものが無ければそのまま、あれば webPicker.tabClose(tabCloseView(draft))', () => {
    const a = fn(ts, 'askDiscard');
    expect(a).toMatch(/hasUnsavedInput\(draft, takes\.size\)\) \{ discardDo\(kind\); return; \}/);
    expect(a).toMatch(/webPicker\.tabClose\(tabCloseView\(draft\)\)/);
  });
  it('答え: close → discardGo、cancel → discardBack（光標を戻す）', () => {
    expect(ts).toMatch(/m\.t === 'tabCloseAct'\)[\s\S]{0,200}m\.act === 'close' \? discardGo\(\) : discardBack\(\)/);
  });
});
