import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CounterSession } from '../api/counter';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { buildTabResetPatch } from './slipTabState';
import { mergeSplitBack, splitGroupOf, splitReturnBlock, splitReturnRows, splitReturnRowText, type SplitGroupTab } from './slipSplit';

const api = vi.hoisted(() => ({
  cancelCounterSession: vi.fn(async () => undefined),
  closeCounterIpad: vi.fn(async () => undefined),
  listCounterSessionsByTab: vi.fn(async () => []),
  releaseCounterSessionFromTab: vi.fn(async () => undefined),
}));
vi.mock('../api/counter', async importOriginal => ({ ...await importOriginal<typeof import('../api/counter')>(), ...api }));
const close = vi.hoisted(() => ({ releaseCounterTabsForClose: vi.fn(async () => true), completeCounterTabRestore: vi.fn() }));
vi.mock('./counterTabClose', async importOriginal => ({ ...await importOriginal<typeof import('./counterTabClose')>(), ...close }));
const store = vi.hoisted(() => ({ returnSplitToOrigin: vi.fn(() => true), getTab: vi.fn((id: string) => ({ id })) }));
vi.mock('../stores/useSlipTabStore', () => ({ useSlipTabStore: { getState: () => store } }));
vi.mock('./counterDiscardedSessions', () => ({ discardCounterSession: vi.fn(), isCounterSessionDiscarded: () => false }));

const row = (o: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), ...o });
const adjust = (amount: number) => row({ productName: '運賃', amount: String(amount), unitPrice: '0' });
const s = (o: Partial<CounterSession>) => ({ id: 'x', status: 'COMPLETED', ...o }) as CounterSession;

describe('A 審 F4・Codex: 金額のみの調整行を足し合わせて消さない', () => {
  it('🔴 同じ名前の調整行は別の行のまま戻る（-1000 と -500 が両方残る）', () => {
    const merged = mergeSplitBack([adjust(-1000)], [adjust(-500)]);
    const rows = merged.filter(r => r.productName === '運賃');
    expect(rows.map(r => Number(r.amount))).toEqual([-1000, -500]);
  });
  it('🔴 札にも調整行の金額の変化が出る', () => {
    const rows = splitReturnRows([adjust(-1000)], [adjust(-1000), adjust(-500)]);
    expect(rows).toHaveLength(1);
    expect(splitReturnRowText(rows[0])).toBe('運賃 ¥-1,000 → ¥-1,500');
  });
  it('重さのある行は今まで通り総重量で出す', () => {
    const w = (g: string) => row({ productName: '銅A', grossWeight: g, unitPrice: '100' });
    const rows = splitReturnRows([w('30')], [w('45')]);
    expect(splitReturnRowText(rows[0])).toBe('銅A 30 → 45');
  });
});

describe('A 審 F1・F2・F3: 消した後にまとまりを残さない', () => {
  const origin = (o: Partial<SplitGroupTab> = {}): SplitGroupTab => ({ id: 'o', splitGen: 'g1', ...o });
  const child: SplitGroupTab = { id: 'c', splitOrigin: { tabId: 'o', part: 1, gen: 'g1' } };
  it('まとまりは同じ世代のときだけ', () => {
    expect(splitGroupOf([origin(), child], 'o')?.members.map(m => m.tabId)).toEqual(['o', 'c']);
  });
  it('🔴 F1 元のタブを新規にしたら、前の客の枚はまとまりから外れる（元へ戻せない）', () => {
    const fresh = origin({ splitGen: undefined });
    expect(splitGroupOf([fresh, child], 'o')).toBeNull();
    expect(splitGroupOf([fresh, child], 'c')).toBeNull();
  });
  it('🔴 F1 新規の後でまた分けても、前の客の枚は混ざらない', () => {
    const next: SplitGroupTab = { id: 'd', splitOrigin: { tabId: 'o', part: 1, gen: 'g2' } };
    expect(splitGroupOf([origin({ splitGen: 'g2' }), child, next], 'o')?.members.map(m => m.tabId)).toEqual(['o', 'd']);
  });
  it('🔴 F2・F3 クリアは分けた印と「署名を捨てる」合図も消す', () => {
    const patch = buildTabResetPatch();
    for (const k of ['split', 'splitOrigin', 'splitGen', 'counterResetForce', 'splitSignedSession', 'splitHandedSession', 'splitHandoffAt']) {
      expect(k in patch, k).toBe(true);
      expect((patch as Record<string, unknown>)[k], k).toBeUndefined();
    }
  });
});

describe('保存した元の伝票の署名を変わった明細に残さない（A 審 F5・Codex → 裁定 194 保存後も戻せる）', () => {
  const child: SplitGroupTab = { id: 'c', splitOrigin: { tabId: 'o', part: 1, gen: 'g' } };
  it('🔴 買取は元が保存済みでも戻せる（署名はサーバが解いて開き直す）・販売は今まで通り止める', () => {
    expect(splitReturnBlock(child, { id: 'o', savedSlipId: 5, slipStatus: 'SAVED' })).toBeNull();
    expect(splitReturnBlock(child, { id: 'o', savedSlipId: 5, slipStatus: 'SAVED', slipType: 'SALE' })).toBe('originSaved');
  });
  it('元が未保存なら戻せる', () => {
    expect(splitReturnBlock(child, { id: 'o', savedSlipId: null })).toBeNull();
  });
  it('印刷済みの理由が優先', () => {
    expect(splitReturnBlock(child, { id: 'o', savedSlipId: 5, slipStatus: 'PRINTED' })).toBe('printed');
  });
});

describe('runSplitReturn（Codex: 受け取った受付も iPad を閉じる）', () => {
  beforeEach(() => { vi.clearAllMocks(); store.returnSplitToOrigin.mockReturnValue(true); close.releaseCounterTabsForClose.mockResolvedValue(true); });
  const run = async (child: CounterSession[], origin: CounterSession[]) => {
    const { runSplitReturn } = await import('./slipSplitReturn');
    return runSplitReturn('c', 'o', child, origin);
  };
  it('🔴 受け取った枚の受付も iPad を閉じてからタブを放す', async () => {
    const order: string[] = [];
    api.closeCounterIpad.mockImplementation(async () => { order.push('close'); });
    api.releaseCounterSessionFromTab.mockImplementation(async () => { order.push('release'); });
    await expect(run([s({ id: 'k', signedAt: 'x', collectedAt: 'y' })], [])).resolves.toBe(true);
    expect(order).toEqual(['close', 'release']);
    expect(api.closeCounterIpad).toHaveBeenCalledWith('k');
  });
  it('🔴 元のタブの受け取った署名済み受付も iPad を閉じ、署名を捨てる合図を送る', async () => {
    await run([], [s({ id: 'm', signedAt: 'x', collectedAt: 'y' })]);
    expect(api.closeCounterIpad).toHaveBeenCalledWith('m');
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c', { dropSignature: true });
  });
  it('🔴 途中で失敗したら行を動かさない（押し直せる）', async () => {
    api.closeCounterIpad.mockRejectedValueOnce(new Error('net'));
    await expect(run([s({ id: 'k' })], [])).resolves.toBe(false);
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
  });
  it('タブを放せなければ行を動かさない', async () => {
    close.releaseCounterTabsForClose.mockResolvedValue(false);
    await expect(run([], [])).resolves.toBe(false);
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
  });
  it('元の署名前の受付は止めない', async () => {
    await run([], [s({ id: 'm', status: 'IN_PROGRESS' })]);
    expect(api.cancelCounterSession).not.toHaveBeenCalled();
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c', { dropSignature: false });
  });
});
