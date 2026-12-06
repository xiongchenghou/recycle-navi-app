import { describe, it, expect, beforeEach, afterEach } from 'vitest';

/**
 * 記録ストアの結合テスト（純 zustand — DOM 不要、`useSlipTabStore.test.ts` と同じ流儀）。
 *
 * ここで確かめるのは<b>純関数では踏めない部分</b>:
 * 伝票ストアの実際の action を叩いたときに記録が付くか、
 * 取り消しが本当に画面の値を戻すか、取り消し自身が記録されないか。
 */
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;

const { useSlipTabStore } = await import('./useSlipTabStore');
const { useSlipEditLogStore, startEditLogRecording, markNextChange } = await import('./useSlipEditLogStore');
const { buildTabResetPatch } = await import('../utils/slipTabState');

let stop: (() => void) | null = null;

function activeId(): string {
  return useSlipTabStore.getState().activeTabId;
}
function tabNow() {
  const s = useSlipTabStore.getState();
  return s.tabs.find(t => t.id === s.activeTabId)!;
}
function log() {
  return useSlipEditLogStore.getState().edits;
}

beforeEach(() => {
  store.clear();
  useSlipTabStore.getState().closeAllTabs();
  useSlipEditLogStore.getState()._reset();
  stop = startEditLogRecording();
});

afterEach(() => {
  stop?.();
  stop = null;
});

describe('記録が付く', () => {
  it('重量を打つと記録が生える', () => {
    useSlipTabStore.getState().updateTabItem(activeId(), 0, { grossWeight: '1234.5' });
    expect(log()).toHaveLength(1);
    expect(log()[0].changes[0]).toMatchObject({ row: 0, field: 'grossWeight', after: '1234.5' });
  });

  it('車号・顧客名も付く', () => {
    const id = activeId();
    useSlipTabStore.getState().updateTabField(id, 'plateNo', '8801');
    useSlipTabStore.getState().updateTabField(id, 'customerName', '柳沢商店');
    expect(log()).toHaveLength(2);
  });

  it('⚠️ 入力ではない書き込みは記録しない（保存中フラグ・エラー・商品一覧の開閉）', () => {
    const id = activeId();
    useSlipTabStore.getState().markTabSaving(id, true);
    useSlipTabStore.getState().markTabError(id, 'だめ');
    useSlipTabStore.getState().clearTabError(id);
    useSlipTabStore.getState().setShowProductSelector(id, 3);
    useSlipTabStore.getState().setSlipStatus(id, 'SAVED');
    useSlipTabStore.getState().syncSlipVersion(id, 5);
    expect(log()).toHaveLength(0);
  });

  it('タブを増やす・切り替えるだけでは記録しない', () => {
    useSlipTabStore.getState().addTab();
    useSlipTabStore.getState().setActiveTab(useSlipTabStore.getState().tabs[0].id);
    expect(log()).toHaveLength(0);
  });
});

describe('⭐ クリアと取り消し — 本命の経路', () => {
  function fillOneSlip() {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabField(id, 'plateNo', '8801');
    s.updateTabField(id, 'customerName', '柳沢商店');
    s.updateTabItem(id, 0, { productName: '鉄くず' });
    s.updateTabItem(id, 0, { grossWeight: '1234.5' });
    s.updateTabItem(id, 0, { unitPrice: '43' });
    return id;
  }

  it('クリアは1件にまとまり、「クリア」と分かる', () => {
    const id = fillOneSlip();
    const before = log().length;

    markNextChange('clear');
    useSlipTabStore.getState().updateTabFields(id, buildTabResetPatch());

    expect(log()).toHaveLength(before + 1);
    expect(log()[log().length - 1].kind).toBe('clear');
  });

  it('⭐⭐ クリアを取り消すと、車号・顧客名・明細がすべて戻る', () => {
    const id = fillOneSlip();
    markNextChange('clear');
    useSlipTabStore.getState().updateTabFields(id, buildTabResetPatch());

    expect(tabNow().plateNo).toBe('');
    expect(tabNow().items[0].grossWeight).toBe('');

    useSlipEditLogStore.getState().undo(id);

    expect(tabNow().plateNo).toBe('8801');
    expect(tabNow().customerName).toBe('柳沢商店');
    expect(tabNow().items[0].productName).toBe('鉄くず');
    expect(tabNow().items[0].grossWeight, '⭐ 重量が戻っていない').toBe('1234.5');
    expect(tabNow().items[0].unitPrice).toBe('43');
  });

  it('戻したあと、正味と金額が計算し直されている', () => {
    const id = fillOneSlip();
    markNextChange('clear');
    useSlipTabStore.getState().updateTabFields(id, buildTabResetPatch());
    useSlipEditLogStore.getState().undo(id);

    expect(tabNow().items[0].netWeight).toBe('1234.5');
    // fillOneSlip は既定の PURCHASE タブなので、floor に加えて5円へ向下取整される
    // （大王の裁定 2026-08-21）: floor(1234.5×43)=53083 → floor(53083/5)*5=53080
    expect(Number(tabNow().items[0].amount)).toBe(Math.floor(Math.floor(1234.5 * 43) / 5) * 5);
    expect(tabNow().totalAmount).toBeGreaterThan(0);
  });

  it('⭐ 取り消し自身は記録されない（押すたびに履歴が伸びない）', () => {
    const id = fillOneSlip();
    markNextChange('clear');
    useSlipTabStore.getState().updateTabFields(id, buildTabResetPatch());
    const n = log().length;

    useSlipEditLogStore.getState().undo(id);
    expect(log()).toHaveLength(n);
  });

  it('取り消し → やり直しでクリア後の状態に戻る', () => {
    const id = fillOneSlip();
    markNextChange('clear');
    useSlipTabStore.getState().updateTabFields(id, buildTabResetPatch());
    useSlipEditLogStore.getState().undo(id);
    expect(tabNow().plateNo).toBe('8801');

    useSlipEditLogStore.getState().redo(id);
    expect(tabNow().plateNo).toBe('');
    expect(tabNow().items[0].grossWeight).toBe('');
  });
});

describe('行削除の取り消し・やり直しと金額', () => {
  it.each(['250', '0'])('単価%sの未完成行は削除後も取り消し・やり直し・記録から復元できる', (price) => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: 'アルミ缶', unitPrice: price });
    expect(tabNow().items[0].amount).toBe('');
    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    const deleted = log().find(e => e.kind === 'row-delete')!;
    expect(deleted.changes).toContainEqual({ row: 0, field: 'amount', before: '', after: '' });
    expect(localStorage.getItem('slip-edit-log')).toBeTruthy();
    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();
    expect(log().find(e => e.kind === 'row-delete')?.changes)
      .toContainEqual({ row: 0, field: 'amount', before: '', after: '' });

    expect(useSlipEditLogStore.getState().undo(id)).not.toBeNull();
    expect(tabNow().items[0].productName).toBe('アルミ缶');
    expect(tabNow().items[0].unitPrice).toBe(price);
    expect(tabNow().items[0].amount).toBe('');
    expect(useSlipEditLogStore.getState().redo(id)).not.toBeNull();
    expect(tabNow().items[0].productName).toBe('');
    expect(tabNow().items[0].amount).toBe('');
    expect(useSlipEditLogStore.getState().restoreById(deleted.id, id)).not.toBeNull();
    expect(tabNow().items[0].productName).toBe('アルミ缶');
    expect(tabNow().items[0].unitPrice).toBe(price);
    expect(tabNow().items[0].amount).toBe('');
  });

  it('品名だけの未完成行は削除・取消・再実行後も空金額を保つ', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: '品名だけ' });
    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    expect(useSlipEditLogStore.getState().undo(id)).not.toBeNull();
    expect(tabNow().items[0].productName).toBe('品名だけ');
    expect(tabNow().items[0].amount).toBe('');
    expect(useSlipEditLogStore.getState().redo(id)).not.toBeNull();
    expect(tabNow().items[0].productName).toBe('');
    expect(tabNow().items[0].amount).toBe('');
  });

  it('旧版の単価0記録には同値金額の証拠がないため安全に止める', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: '無償品', unitPrice: '0' });
    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    const saved = JSON.parse(localStorage.getItem('slip-edit-log')!);
    saved.edits = saved.edits.map((e: { kind?: string; changes: { field: string }[] }) => e.kind === 'row-delete'
      ? { ...e, changes: e.changes.filter(c => c.field !== 'amount') }
      : e);
    localStorage.setItem('slip-edit-log', JSON.stringify(saved));
    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();

    expect(useSlipEditLogStore.getState().undo(id)).toBeNull();
    expect(tabNow().items[0].productName).toBe('');
    expect(log().find(e => e.kind === 'row-delete')?.undone).toBeUndefined();
  });

  it('旧版記録の物理行は再読込後に取り消しても金額を再計算できる', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: 'A', grossWeight: '2', unitPrice: '250' });
    s.updateTabItem(id, 1, { productName: 'B', grossWeight: '3', unitPrice: '250' });
    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    const saved = JSON.parse(localStorage.getItem('slip-edit-log')!);
    saved.edits = saved.edits.map((e: { kind?: string; changes: { field: string }[] }) => e.kind === 'row-delete'
      ? { ...e, changes: e.changes.filter(c => c.field !== 'amount') }
      : e);
    localStorage.setItem('slip-edit-log', JSON.stringify(saved));
    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();

    expect(useSlipEditLogStore.getState().undo(id)).not.toBeNull();
    expect(tabNow().items[0].amount).toBe('500');
    expect(tabNow().items[1].amount).toBe('750');
    expect(tabNow().totalAmount).toBe(1250);
    expect(JSON.parse(localStorage.getItem('slip-edit-log')!).edits.find((e: { kind?: string }) => e.kind === 'row-delete').undone).toBe(true);
  });

  it('旧版記録で手入力額の原値がないときは取り消しを止める', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: 'A', grossWeight: '2', unitPrice: '250' });
    s.updateTabItem(id, 1, { productName: '運賃', amount: '-300' });
    s.updateTabItem(id, 2, { productName: 'B', grossWeight: '3', unitPrice: '250' });
    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    const saved = JSON.parse(localStorage.getItem('slip-edit-log')!);
    saved.edits = saved.edits.map((e: { kind?: string; changes: { field: string }[] }) => e.kind === 'row-delete'
      ? { ...e, changes: e.changes.filter(c => c.field !== 'amount') }
      : e);
    localStorage.setItem('slip-edit-log', JSON.stringify(saved));
    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();

    const before = tabNow().totalAmount;
    expect(useSlipEditLogStore.getState().undo(id)).toBeNull();
    expect(tabNow().totalAmount).toBe(before);
    expect(tabNow().items[0].amount).toBe('-300');
    expect(log().find(e => e.kind === 'row-delete')?.undone).toBeUndefined();
    expect(JSON.parse(localStorage.getItem('slip-edit-log')!).edits.find((e: { kind?: string }) => e.kind === 'row-delete').undone).toBeUndefined();
  });

  it.each([1, 2])('旧版記録で %i 行目を削除したあとも、再読込後の合計は正しい', (deleted) => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    for (let i = 0; i < 3; i++) {
      s.updateTabItem(id, i, { productName: String.fromCharCode(65 + i), grossWeight: String(i + 2), unitPrice: '250' });
    }
    markNextChange('row-delete');
    s.clearTabItemRow(id, deleted);
    useSlipEditLogStore.getState().undo(id);
    const saved = JSON.parse(localStorage.getItem('slip-edit-log')!);
    saved.edits = saved.edits.map((e: { kind?: string; changes: { field: string }[] }) => e.kind === 'row-delete'
      ? { ...e, changes: e.changes.filter(c => c.field !== 'amount') }
      : e);
    localStorage.setItem('slip-edit-log', JSON.stringify(saved));
    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();

    expect(useSlipEditLogStore.getState().redo(id)).not.toBeNull();
    expect(tabNow().totalAmount).toBe(deleted === 1 ? 1500 : 1250);
    expect(tabNow().items[2].amount).toBe('');
  });

  it('旧版記録と現在の行が合わない場合、やり直しを止める', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: 'A', grossWeight: '2', unitPrice: '250' });
    s.updateTabItem(id, 1, { productName: 'B', grossWeight: '3', unitPrice: '250' });
    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    useSlipEditLogStore.getState().undo(id);
    const saved = JSON.parse(localStorage.getItem('slip-edit-log')!);
    saved.edits = saved.edits.map((e: { kind?: string; changes: { field: string }[] }) => e.kind === 'row-delete'
      ? { ...e, changes: e.changes.filter(c => c.field !== 'amount') }
      : e);
    localStorage.setItem('slip-edit-log', JSON.stringify(saved));
    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();
    stop?.();
    stop = null;
    s.updateTabItem(id, 1, { grossWeight: '4' });

    const before = tabNow().totalAmount;
    expect(useSlipEditLogStore.getState().redo(id)).toBeNull();
    expect(tabNow().totalAmount).toBe(before);
    expect(log().find(e => e.kind === 'row-delete')?.undone).toBe(true);
  });

  it('旧版が保存した行削除記録を読み直しても、空行の残額を合計しない', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: 'A', grossWeight: '2', unitPrice: '250' });
    s.updateTabItem(id, 1, { productName: 'B', grossWeight: '3', unitPrice: '250' });
    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    useSlipEditLogStore.getState().undo(id);
    expect(tabNow().totalAmount).toBe(1250);

    const saved = JSON.parse(localStorage.getItem('slip-edit-log')!);
    saved.edits = saved.edits.map((e: { kind?: string; changes: { field: string }[] }) => e.kind === 'row-delete'
      ? { ...e, changes: e.changes.filter(c => c.field !== 'amount') }
      : e);
    localStorage.setItem('slip-edit-log', JSON.stringify(saved));
    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();

    useSlipEditLogStore.getState().redo(id);
    expect(tabNow().items[0].amount).toBe('750');
    expect(tabNow().items[1].amount).toBe('');
    expect(tabNow().totalAmount).toBe(750);
  });

  it('旧版の行削除記録で手入力額を証明できないときは、やり直しを止め入力を保つ', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: 'A', grossWeight: '2', unitPrice: '250' });
    s.updateTabItem(id, 1, { productName: '運賃', amount: '-300' });
    s.updateTabItem(id, 2, { productName: 'B', grossWeight: '3', unitPrice: '250' });
    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    useSlipEditLogStore.getState().undo(id);
    expect(tabNow().totalAmount).toBe(950);

    const saved = JSON.parse(localStorage.getItem('slip-edit-log')!);
    saved.edits = saved.edits.map((e: { kind?: string; changes: { field: string }[] }) => e.kind === 'row-delete'
      ? { ...e, changes: e.changes.filter(c => c.field !== 'amount') }
      : e);
    localStorage.setItem('slip-edit-log', JSON.stringify(saved));
    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();

    expect(useSlipEditLogStore.getState().redo(id)).toBeNull();
    expect(tabNow().items[0].amount).toBe('500');
    expect(tabNow().items[1].amount).toBe('-300');
    expect(tabNow().items[2].amount).toBe('750');
    expect(tabNow().totalAmount).toBe(950);
    expect(log().find(e => e.kind === 'row-delete')?.undone).toBe(true);
  });

  it('末尾へずれた行の金額も消え、やり直し後の合計は残った行だけになる', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: 'アルミ缶', grossWeight: '2', unitPrice: '250' });
    s.updateTabItem(id, 1, { productName: 'アルミ缶', grossWeight: '3', unitPrice: '250' });
    expect(tabNow().totalAmount).toBe(1250);

    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    expect(tabNow().totalAmount).toBe(750);

    const edits = useSlipEditLogStore.getState();
    edits.undo(id);
    expect(tabNow().items[0].amount).toBe('500');
    expect(tabNow().items[1].amount).toBe('750');
    expect(tabNow().totalAmount).toBe(1250);

    edits.redo(id);
    expect(tabNow().items[0].productName).toBe('アルミ缶');
    expect(tabNow().items[0].grossWeight).toBe('3');
    expect(tabNow().items[0].amount).toBe('750');
    expect(tabNow().items[1].productName).toBe('');
    expect(tabNow().items[1].amount).toBe('');
    expect(tabNow().totalAmount).toBe(750);
  });

  it('具名の金額調整行は削除・復元を往復しても保ち、末尾の空行に額を残さない', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabItem(id, 0, { productName: 'アルミ缶', grossWeight: '2', unitPrice: '250' });
    s.updateTabItem(id, 1, { productName: '運賃', amount: '-300' });
    s.updateTabItem(id, 2, { productName: 'アルミ缶', grossWeight: '3', unitPrice: '250' });
    expect(tabNow().totalAmount).toBe(950);

    markNextChange('row-delete');
    s.clearTabItemRow(id, 0);
    expect(tabNow().totalAmount).toBe(450);

    const edits = useSlipEditLogStore.getState();
    edits.undo(id);
    expect(tabNow().items[1].productName).toBe('運賃');
    expect(tabNow().items[1].amount).toBe('-300');
    expect(tabNow().totalAmount).toBe(950);

    edits.redo(id);
    expect(tabNow().items[0].productName).toBe('運賃');
    expect(tabNow().items[0].amount).toBe('-300');
    expect(tabNow().items[1].amount).toBe('750');
    expect(tabNow().items[2].amount).toBe('');
    expect(tabNow().totalAmount).toBe(450);
  });
});

describe('⭐ 何手でも戻れる', () => {
  it('3回の編集を1つずつ遡れる', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabField(id, 'plateNo', '1111');
    s.updateTabField(id, 'customerName', '甲');
    s.updateTabItem(id, 0, { grossWeight: '100' });
    expect(log()).toHaveLength(3);

    const u = useSlipEditLogStore.getState();
    u.undo(id);
    expect(tabNow().items[0].grossWeight).toBe('');
    u.undo(id);
    expect(tabNow().customerName).toBe('');
    u.undo(id);
    expect(tabNow().plateNo).toBe('');

    // これ以上は戻らない
    expect(u.undo(id)).toBeNull();
  });
});

describe('タブの独立', () => {
  it('別タブで取り消しても、こちらのタブは動かない', () => {
    const a = activeId();
    useSlipTabStore.getState().updateTabField(a, 'plateNo', '1111');

    useSlipTabStore.getState().addTab();
    const b = activeId();
    expect(b).not.toBe(a);
    useSlipTabStore.getState().updateTabField(b, 'plateNo', '2222');

    useSlipEditLogStore.getState().undo(b);

    const tabs = useSlipTabStore.getState().tabs;
    expect(tabs.find(t => t.id === a)!.plateNo, 'A タブが巻き込まれた').toBe('1111');
    expect(tabs.find(t => t.id === b)!.plateNo).toBe('');
  });
});

describe('タブを閉じたとき', () => {
  it('内容のあるタブを閉じると記録に残る', () => {
    const id = activeId();
    useSlipTabStore.getState().updateTabField(id, 'plateNo', '8801');
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '247' });
    useSlipTabStore.getState().addTab();

    markNextChange('tab-close');
    useSlipTabStore.getState().closeTab(id);

    const last = log()[log().length - 1];
    expect(last.kind).toBe('tab-close');
    expect(last.changes.find(c => c.row === 0 && c.field === 'grossWeight')?.before).toBe('247');
  });

  it('空のタブを閉じても記録しない', () => {
    const id = activeId();
    useSlipTabStore.getState().addTab();
    useSlipTabStore.getState().closeTab(id);
    expect(log()).toHaveLength(0);
  });
});

describe('世代 — 同じタブ id が使い回されても混ざらない', () => {
  it('クリアの前後で世代が変わり、合流しない', () => {
    const id = activeId();
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '100' });

    markNextChange('clear');
    useSlipTabStore.getState().updateTabFields(id, buildTabResetPatch());

    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '200' });

    const gens = log().map(e => e.generation);
    expect(new Set(gens).size, '世代が増えていない').toBeGreaterThan(1);
  });
});

describe('宣言忘れへの保険', () => {
  it('markNextChange を呼ばなくても、多欄が同時に動けば破壊として記録される', () => {
    const id = activeId();
    useSlipTabStore.getState().updateTabField(id, 'plateNo', '8801');
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '247' });

    // 宣言せずにクリア
    useSlipTabStore.getState().updateTabFields(id, buildTabResetPatch());

    const last = log()[log().length - 1];
    expect(last.changes.length).toBeGreaterThan(1);
    // ⚠️ ラベルは名乗らせない（品名選択も多欄同時なので「クリア」と決めつけると嘘になる）
    expect(last.kind).toBeUndefined();
    // ★ 失われるのはラベルだけ。値は必ず残る
    expect(last.changes.find(c => c.row === 0 && c.field === 'grossWeight')?.before).toBe('247');
  });

  it('古い宣言は次の操作に付かない（250ms を過ぎたら捨てる）', async () => {
    const id = activeId();
    markNextChange('row-delete');
    await new Promise(r => setTimeout(r, 300));
    useSlipTabStore.getState().updateTabField(id, 'plateNo', '8801');
    expect(log()[0].kind).toBeUndefined();
  });
});

describe('再読込をまたぐ', () => {
  it('書いた記録が localStorage から戻る', () => {
    const id = activeId();
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '1234.5' });
    markNextChange('clear');
    useSlipTabStore.getState().updateTabFields(id, buildTabResetPatch());

    // ここまでで破壊的操作の同期書き出しが済んでいるはず
    expect(store.get('slip-edit-log'), '同期で書けていない').toBeTruthy();

    useSlipEditLogStore.getState()._reset();
    useSlipEditLogStore.getState().hydrate();

    const restored = useSlipEditLogStore.getState().edits;
    expect(restored.length).toBeGreaterThan(0);
    const clear = restored.find(e => e.kind === 'clear')!;
    expect(clear.changes.find(c => c.field === 'grossWeight')?.before).toBe('1234.5');
  });
});

describe('⭐⭐ 錠 — 確定済みの伝票へは書き戻さない（ストア側で持つ）', () => {
  /**
   * ⚠️ 一覧は確定済みのとき復元ボタンを描かないが、**それだけが錠だと
   * JSX をいじった日に黙って外れる**（統括窓の査読 2026-08-16）。
   * しかも書き戻しの入口は3つあり、Ctrl+Z は**キー1つで届く**。
   * 印刷済＝その場で現金を渡し終えた伝票なので、これは金の話。
   */
  function fillThenLock(status: 'PRINTED' | 'LEDGER_CONFIRMED' | 'VOID') {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabField(id, 'plateNo', '8801');
    s.updateTabItem(id, 0, { grossWeight: '247.0' });
    s.setSlipStatus(id, status);
    return id;
  }

  it.each(['PRINTED', 'LEDGER_CONFIRMED', 'VOID'] as const)('%s では Ctrl+Z が効かない', (status) => {
    const id = fillThenLock(status);
    const before = tabNow().items[0].grossWeight;

    expect(useSlipEditLogStore.getState().undo(id), '錠が掛かったタブを戻してしまった').toBeNull();
    expect(tabNow().items[0].grossWeight, '確定済みの伝票が書き換わった').toBe(before);
  });

  it.each(['PRINTED', 'LEDGER_CONFIRMED', 'VOID'] as const)('%s では一覧からの復元も拒む', (status) => {
    const id = fillThenLock(status);
    const anyEdit = log()[0];
    const before = tabNow().items[0].grossWeight;

    expect(useSlipEditLogStore.getState().restoreById(anyEdit.id, id)).toBeNull();
    expect(tabNow().items[0].grossWeight).toBe(before);
  });

  it('⭐ 反証: 入力中（INPUTTING）なら今までどおり戻せる', () => {
    const id = activeId();
    const s = useSlipTabStore.getState();
    s.updateTabField(id, 'plateNo', '8801');
    s.updateTabItem(id, 0, { grossWeight: '247.0' });

    expect(useSlipEditLogStore.getState().undo(id)).not.toBeNull();
    expect(tabNow().items[0].grossWeight).toBe('');
  });

  it('錠を拒んだとき、記録の状態（取消済み）も動かさない', () => {
    const id = fillThenLock('PRINTED');
    const undoneBefore = log().filter(e => e.undone).length;
    useSlipEditLogStore.getState().undo(id);
    expect(log().filter(e => e.undone).length).toBe(undoneBefore);
  });

  it('存在しないタブへは書き戻さない', () => {
    const id = activeId();
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '1' });
    expect(useSlipEditLogStore.getState().restoreById(log()[0].id, 'no-such-tab')).toBeNull();
  });
});
