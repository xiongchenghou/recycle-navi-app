import { describe, it, expect, beforeEach } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { emptySlipFormItem } from '../types';
import { taxMaterialRequest } from '../utils/taxMaterial';
import type { SlipFormItem, Slip, SlipTabState, DraftData } from '../types';

/**
 * updateTabItem の自動計算回帰テスト（純 zustand — DOM 不要）。
 * 計算式そのものは calculation.test.ts が担保する。ここでは
 * 「どの入力状態でどの欄が埋まる/消えるか」という分岐を固定する。
 */

function tabId(): string {
  return useSlipTabStore.getState().activeTabId;
}

function row(index = 0) {
  const id = tabId();
  return useSlipTabStore.getState().tabs.find(t => t.id === id)!.items[index];
}

function totals() {
  const id = tabId();
  const t = useSlipTabStore.getState().tabs.find(x => x.id === id)!;
  return { totalAmount: t.totalAmount, taxAmount: t.taxAmount };
}

function setRow(index: number, changes: Partial<SlipFormItem>) {
  useSlipTabStore.getState().updateTabItem(tabId(), index, changes);
}

beforeEach(() => {
  // 各テストを空タブ1枚から開始する
  useSlipTabStore.getState().closeAllTabs();
});

describe('updateTabItem — 正常系（回帰）', () => {
  it('総重量・皮重・ダスト率・単価から ダスト引/正味/金額 を算出する', () => {
    setRow(0, { grossWeight: '1000', emptyWeight: '200', dustRate: '5', unitPrice: '50' });
    const it0 = row();
    // 基礎重量 800 × 5% = 40、正味 1000-200-40 = 760、金額 floor(760×50)=38000
    expect(it0.dustDeduction).toBe('40');
    expect(it0.netWeight).toBe('760');
    expect(it0.amount).toBe('38000');
    expect(totals().totalAmount).toBe(38000);
  });

  it('重量引も正味から差し引く', () => {
    setRow(0, { grossWeight: '1000', emptyWeight: '0', weightDeduction: '100', unitPrice: '10' });
    expect(row().netWeight).toBe('900');
    expect(row().amount).toBe('9000');
  });
});

describe('updateTabItem — 負単価（逆有償）P0-2', () => {
  it('負単価でも金額を算出し、合計に反映する', () => {
    setRow(0, { grossWeight: '100', unitPrice: '-30' });
    expect(row().netWeight).toBe('100');
    expect(row().amount).toBe('-3000');
    expect(totals().totalAmount).toBe(-3000);
  });

  it('負の金額は FLOOR（-∞方向）で丸める。買いはさらに5円へ向下取整（大王の裁定 2026-08-21）', () => {
    // 正味 10.5 × -3 = -31.5 → floor → -32 → 5円floor(-∞方向) → -35
    setRow(0, { grossWeight: '10.5', unitPrice: '-3' });
    expect(row().netWeight).toBe('10.5');
    expect(row().amount).toBe('-35');
  });

  it('複数行の負合計と負の消費税', () => {
    setRow(0, { grossWeight: '100', unitPrice: '-30' });
    setRow(1, { grossWeight: '100', unitPrice: '-30' });
    // 合計 -6000、内税 round(-6000×10/110) = -545
    expect(totals().totalAmount).toBe(-6000);
    expect(totals().taxAmount).toBe(-545);
  });

  it('正の行と負の行が混在しても合計は相殺される', () => {
    setRow(0, { grossWeight: '100', unitPrice: '50' });   // +5000
    setRow(1, { grossWeight: '100', unitPrice: '-30' });  // -3000
    expect(totals().totalAmount).toBe(2000);
  });
});

describe('updateTabItem — 単価未入力時（P2-4）', () => {
  it('単価が無くても正味重量は ダスト引 を含めて算出する', () => {
    setRow(0, { grossWeight: '100', dustRate: '10' });
    expect(row().dustDeduction).toBe('10');
    expect(row().netWeight).toBe('90');
    expect(row().amount).toBe('');
  });

  it('単価 0 は金額欄を空にする（0円行を作らない）', () => {
    setRow(0, { grossWeight: '100', unitPrice: '0' });
    expect(row().netWeight).toBe('100');
    expect(row().amount).toBe('');
    expect(totals().totalAmount).toBe(0);
  });
});

describe('updateTabItem — 入力途中の中間状態', () => {
  it('単価が "-" だけでも NaN を書き込まない', () => {
    setRow(0, { grossWeight: '100', unitPrice: '-' });
    expect(row().netWeight).toBe('100');
    expect(row().amount).toBe('');
    expect(Number.isNaN(totals().totalAmount)).toBe(false);
    expect(totals().totalAmount).toBe(0);
  });

  it('総重量が "1." でも正味を算出できる', () => {
    setRow(0, { grossWeight: '1.', unitPrice: '100' });
    expect(row().netWeight).toBe('1');
    expect(row().amount).toBe('100');
  });
});

describe('updateTabItem — クリア', () => {
  it('総重量を消すと計算欄がすべて空になる', () => {
    setRow(0, { grossWeight: '1000', dustRate: '5', unitPrice: '50' });
    expect(row().amount).not.toBe('');
    setRow(0, { grossWeight: '' });
    expect(row().dustDeduction).toBe('');
    expect(row().netWeight).toBe('');
    expect(row().amount).toBe('');
    expect(totals().totalAmount).toBe(0);
  });

  it('単価だけ消しても正味重量は残る', () => {
    setRow(0, { grossWeight: '100', dustRate: '10', unitPrice: '50' });
    setRow(0, { unitPrice: '' });
    expect(row().netWeight).toBe('90');
    expect(row().amount).toBe('');
  });
});

describe('addTabFromDraft — サーバー下書きを開く', () => {
  /** saveAsDraft が作る payloadJson と同じ形（{ tab: <SlipTabState> }） */
  function payload(overrides: Record<string, unknown> = {}): string {
    const id = tabId();
    const t = useSlipTabStore.getState().tabs.find(x => x.id === id)!;
    return JSON.stringify({ tab: { ...t, ...overrides } });
  }

  function activeTab() {
    const id = tabId();
    return useSlipTabStore.getState().tabs.find(t => t.id === id)!;
  }

  it('入力内容を復元し、下書きIDとversionを保持する', () => {
    setRow(0, { productName: '鉄くず', grossWeight: '1000', unitPrice: '50' });
    const json = payload({ plateNo: '品川 1234', customerName: '山田商店' });
    useSlipTabStore.getState().closeAllTabs();

    const result = useSlipTabStore.getState().addTabFromDraft(7, 3, json);

    expect(result).toBe('new');
    const t = activeTab();
    expect(t.plateNo).toBe('品川 1234');
    expect(t.customerName).toBe('山田商店');
    expect(t.items[0].productName).toBe('鉄くず');
    expect(t.items[0].amount).toBe('50000');
    expect(t.serverDraftId).toBe(7);
    expect(t.serverDraftVersion).toBe(3);
  });

  it('旧画面の理由付き材質選択は下書き再開後の保存へ引き継ぎ、監査者は引き継がない', () => {
    setRow(0, {
      productName: '銅線', itemId: 77,
      taxMaterialClassification: 'OTHER_METAL', taxMaterialClassificationSource: 'MANUAL_OVERRIDE',
      taxMaterialOriginalClassification: 'COPPER_BASED', taxMaterialOverrideReason: ' 成分確認済み ',
      taxMaterialOverriddenBy: '以前の担当者', taxMaterialOverriddenAt: '2026-09-01T12:00:00',
    });
    const json = payload();
    useSlipTabStore.getState().closeAllTabs();
    useSlipTabStore.getState().addTabFromDraft(27, 1, json);
    const restored = activeTab().items[0];
    expect(taxMaterialRequest(restored)).toEqual({
      taxMaterialClassification: 'OTHER_METAL', taxMaterialOverrideReason: '成分確認済み',
    });
    expect(restored.itemId).toBeUndefined();
    expect(restored.taxMaterialOriginalClassification).toBeUndefined();
    expect(restored.taxMaterialOverriddenBy).toBeUndefined();
    expect(restored.taxMaterialOverriddenAt).toBeUndefined();
  });

  it('通常の下書き再開では古い材質既定を保存リクエストに持ち込まない', () => {
    setRow(0, {
      productName: 'アルミサッシ',
      taxMaterialClassification: 'UNCLASSIFIED', taxMaterialClassificationSource: 'PRODUCT_DEFAULT',
    });
    const json = payload();
    useSlipTabStore.getState().closeAllTabs();
    useSlipTabStore.getState().addTabFromDraft(28, 1, json);
    expect(taxMaterialRequest(activeTab().items[0])).toEqual({});
    expect(activeTab().items[0].taxMaterialClassification).toBeUndefined();
  });

  it('下書きは伝票ではないので伝票側の紐付けを持ち込まない', () => {
    // 保存済み伝票のタブから作った payload でも、開いた先は未確定タブになる
    const json = payload({
      savedSlipId: 999, savedSlipNo: 90001, savedSlipVersion: 5, slipStatus: 'PRINTED',
      isDirty: true, hasError: true, errorMessage: '前回の失敗',
    });
    useSlipTabStore.getState().closeAllTabs();

    useSlipTabStore.getState().addTabFromDraft(8, 0, json);

    const t = activeTab();
    expect(t.savedSlipId).toBeNull();
    expect(t.savedSlipNo).toBeNull();
    expect(t.savedSlipVersion).toBeNull();
    expect(t.slipStatus).toBe('INPUTTING');
    expect(t.isDirty).toBe(false);
    expect(t.hasError).toBe(false);
    expect(t.errorMessage).toBe('');
  });

  it('同じ下書きを二度開くと新しいタブを作らず切り替える', () => {
    const json = payload({ plateNo: '練馬 5678' });
    useSlipTabStore.getState().closeAllTabs();

    useSlipTabStore.getState().addTabFromDraft(9, 1, json);
    const firstId = tabId();
    const countAfterFirst = useSlipTabStore.getState().tabs.length;

    // 別タブへ移ってから同じ下書きを開き直す
    useSlipTabStore.getState().addTab();
    const result = useSlipTabStore.getState().addTabFromDraft(9, 1, json);

    expect(result).toBe('switched');
    expect(tabId()).toBe(firstId);
    expect(useSlipTabStore.getState().tabs.length).toBe(countAfterFirst + 1); // addTab の1枚だけ
  });

  it('壊れた payloadJson でも空タブとして開ける', () => {
    useSlipTabStore.getState().closeAllTabs();

    const result = useSlipTabStore.getState().addTabFromDraft(10, 0, '{壊れている');

    expect(result).toBe('new');
    expect(activeTab().serverDraftId).toBe(10);
    expect(activeTab().items.length).toBeGreaterThan(0);
  });

  it('明細が少ない下書きでも空行が補充される', () => {
    const id = tabId();
    const full = useSlipTabStore.getState().tabs.find(t => t.id === id)!;
    const rowCount = full.items.length;
    const json = JSON.stringify({ tab: { ...full, items: [full.items[0]] } });
    useSlipTabStore.getState().closeAllTabs();

    useSlipTabStore.getState().addTabFromDraft(11, 0, json);

    expect(activeTab().items.length).toBe(rowCount);
  });
});

describe('syncSlipVersion — 楽観ロック版数の書き戻し（FE-1）', () => {
  function cur() {
    const id = tabId();
    return useSlipTabStore.getState().tabs.find(t => t.id === id)!;
  }

  it('版数だけを書き換え、編集中フラグには触れない', () => {
    const id = tabId();
    useSlipTabStore.getState().markTabSaved(id, 100, 90001, { version: 2 });
    // 保存後に利用者が続けて打ち込んでいる状態を作る
    useSlipTabStore.getState().updateTabField(id, 'remarks', '追加メモ');
    expect(cur().isDirty).toBe(true);

    // 印刷済みマーク等の応答で版数だけが進むケース
    useSlipTabStore.getState().syncSlipVersion(id, 3);

    expect(cur().savedSlipVersion).toBe(3);
    // 版数同期が「保存済み」に化けて未保存の入力を守るガードを外してはならない
    expect(cur().isDirty).toBe(true);
    expect(cur().remarks).toBe('追加メモ');
  });

  it('版数を返さない後端（undefined / null）では手元の版数を壊さない', () => {
    const id = tabId();
    useSlipTabStore.getState().markTabSaved(id, 100, 90001, { version: 2 });

    useSlipTabStore.getState().syncSlipVersion(id, undefined);
    expect(cur().savedSlipVersion).toBe(2);

    useSlipTabStore.getState().syncSlipVersion(id, null);
    expect(cur().savedSlipVersion).toBe(2);
  });

  it('他のタブの版数は動かさない', () => {
    const first = tabId();
    useSlipTabStore.getState().markTabSaved(first, 100, 90001, { version: 2 });
    useSlipTabStore.getState().addTab();
    const second = tabId();
    useSlipTabStore.getState().markTabSaved(second, 101, 90002, { version: 7 });

    useSlipTabStore.getState().syncSlipVersion(second, 8);

    const tabs = useSlipTabStore.getState().tabs;
    expect(tabs.find(t => t.id === first)!.savedSlipVersion).toBe(2);
    expect(tabs.find(t => t.id === second)!.savedSlipVersion).toBe(8);
  });
});

describe('販売伝票の計上表示状態', () => {
  function saleSlip(saleConfirmedAt: string | null): Slip {
    return {
      id: saleConfirmedAt ? 202 : 201,
      slipNo: saleConfirmedAt ? 90202 : 90201,
      transactionDate: '2026-08-28', customerName: '販売先', plateNo: '1001',
      region: '', operatorName: '田中', remarks: '', totalNetWeight: 700,
      totalAmount: 350000, taxAmount: 31818, slipType: 'SALE', status: 'PRINTED',
      paymentMethod: 'CASH', printedAt: '2026-08-28T10:00:00', ledgerConfirmedAt: null,
      saleConfirmedAt,
      items: [{ productName: '銅線', grossWeight: 750, emptyWeight: 50, netWeight: 700, unitPrice: 500, amount: 350000 }],
    } as unknown as Slip;
  }

  function active() {
    const state = useSlipTabStore.getState();
    return state.tabs.find(t => t.id === state.activeTabId)!;
  }

  it.each([
    [null, 'unconfirmed'],
    ['2026-08-28T10:05:00', 'confirmed'],
  ])('取引履歴から開くと saleConfirmedAt=%s を %s として保持する', (confirmedAt, expected) => {
    useSlipTabStore.getState().addTabFromSlip(saleSlip(confirmedAt));
    expect((active() as unknown as { saleRecordState?: string }).saleRecordState).toBe(expected);
    expect(active().isDirty).toBe(false);
  });

  it('専用 setter は計上状態だけを変え、isDirty と入力内容を変えない', () => {
    useSlipTabStore.getState().addTabFromSlip(saleSlip(null));
    const id = active().id;
    const setter = (useSlipTabStore.getState() as unknown as {
      setSaleRecordState?: (tabId: string, state: 'unconfirmed' | 'confirmed') => void;
    }).setSaleRecordState;

    expect(setter, '計上結果専用の非 dirty setter が必要').toBeTypeOf('function');
    if (!setter) return;
    setter(id, 'confirmed');

    expect((active() as unknown as { saleRecordState?: string }).saleRecordState).toBe('confirmed');
    expect(active().isDirty).toBe(false);
    expect(active().customerName).toBe('販売先');
    expect(active().items[0].productName).toBe('銅線');
    expect(useSlipTabStore.getState().hasUnsavedTabs()).toBe(false);
  });

  it('履歴画面の計上結果は同じ伝票のタブだけを同期し、isDirty を変えない', () => {
    useSlipTabStore.getState().addTabFromSlip(saleSlip(null));
    const saleTab = active();
    useSlipTabStore.getState().addTab();
    const unrelatedTab = active();

    useSlipTabStore.getState().setSaleRecordStateForSlip(saleTab.savedSlipId!, 'confirmed');

    const tabs = useSlipTabStore.getState().tabs;
    expect(tabs.find(t => t.id === saleTab.id)?.saleRecordState).toBe('confirmed');
    expect(tabs.find(t => t.id === saleTab.id)?.isDirty).toBe(false);
    expect(tabs.find(t => t.id === unrelatedTab.id)?.saleRecordState).toBeUndefined();
  });

  it('旧ローカルタブは不明のまま復元し、未計上と決めつけない', () => {
    const oldTab = { ...active(), id: 'legacy-sale', slipType: 'SALE' as const, slipStatus: 'PRINTED' as const };
    delete (oldTab as unknown as { saleRecordState?: string }).saleRecordState;
    useSlipTabStore.getState().restoreFromDraft({
      tabs: [oldTab], activeTabId: oldTab.id, savedAt: Date.now(), epoch: 1,
    });

    const restored = useSlipTabStore.getState().tabs.find(t => t.id === 'legacy-sale')!;
    expect((restored as unknown as { saleRecordState?: string }).saleRecordState).toBeUndefined();
  });

  it('既に開いている非 dirty タブも履歴の最新 saleConfirmedAt で補正する', () => {
    useSlipTabStore.getState().addTabFromSlip(saleSlip(null));
    const opened = active();
    expect(opened.saleRecordState).toBe('unconfirmed');

    useSlipTabStore.getState().addTabFromSlip({
      ...saleSlip('2026-08-28T10:05:00'), id: opened.savedSlipId!,
    });

    expect(active().saleRecordState).toBe('confirmed');
    expect(active().isDirty).toBe(false);
  });
});

describe('販売(SALE)の外税 — 合計は税抜合計+消費税（V25）', () => {
  function cur() {
    const id = tabId();
    return useSlipTabStore.getState().tabs.find(t => t.id === id)!;
  }

  /** 後端 SlipDTO の最小形。型 Slip 側の taxRate 追加は別担当なのでキャストで渡す */
  function saleSlip(over: Record<string, unknown>): Slip {
    return {
      id: 1, slipNo: 90001, transactionDate: '2026-08-01', customerName: '得意先', plateNo: '',
      region: '', operatorName: '', remarks: '', totalNetWeight: 1000,
      slipType: 'SALE', status: 'SAVED', printedAt: null, ledgerConfirmedAt: null,
      items: [{ productName: '鉄', grossWeight: 1000, netWeight: 1000, unitPrice: 49, amount: 49000 }],
      ...over,
    } as unknown as Slip;
  }

  it('仕入から販売へ切り替えると、明細を触らなくても外税で計算し直す', () => {
    // 鉄 ¥49/kg × 1000kg
    setRow(0, { grossWeight: '1000', unitPrice: '49' });
    expect(totals()).toEqual({ totalAmount: 49000, taxAmount: 4455 });  // 仕入=内税

    useSlipTabStore.getState().updateTabFields(tabId(), { slipType: 'SALE' });

    // 単価は税抜。税 4,900 を上乗せして 53,900 を受け取る
    expect(totals()).toEqual({ totalAmount: 53900, taxAmount: 4900 });
  });

  it('税率を 8% にすると 3,920 / 52,920 になる', () => {
    setRow(0, { grossWeight: '1000', unitPrice: '49' });
    useSlipTabStore.getState().updateTabFields(tabId(), { slipType: 'SALE' });

    useSlipTabStore.getState().updateTabField(tabId(), 'taxRate', 8);

    expect(totals()).toEqual({ totalAmount: 52920, taxAmount: 3920 });
  });

  it('販売のまま明細を足しても外税で積み上がる（丸めは伝票につき1回）', () => {
    useSlipTabStore.getState().updateTabFields(tabId(), { slipType: 'SALE' });
    setRow(0, { grossWeight: '1000', unitPrice: '49' });   // 税抜 49,000
    setRow(1, { grossWeight: '100', unitPrice: '10' });    // 税抜  1,000

    // 税抜 50,000 → 税 5,000 → 税込 55,000
    expect(totals()).toEqual({ totalAmount: 55000, taxAmount: 5000 });
  });

  it('仕入は従来どおり内税のまま（既存伝票の口径を変えない）', () => {
    setRow(0, { grossWeight: '1000', unitPrice: '11' });
    expect(totals()).toEqual({ totalAmount: 11000, taxAmount: 1000 });
  });

  it('税率を持たない旧 SALE 伝票を開いても保存値を再計算しない', () => {
    // V25 以前の販売伝票は内税で確定済み。外税式を当てると請求済みの額が遡って動く
    useSlipTabStore.getState().addTabFromSlip(saleSlip({ totalAmount: 49000, taxAmount: 4455 }));

    expect(cur().taxRate).toBeUndefined();
    expect(totals()).toEqual({ totalAmount: 49000, taxAmount: 4455 });
  });

  it('税率を持つ SALE 伝票を開くとその税率で表示する', () => {
    useSlipTabStore.getState().addTabFromSlip(
      saleSlip({ id: 2, taxRate: 8, totalAmount: 52920, taxAmount: 3920 }));

    expect(cur().taxRate).toBe(8);
    expect(totals()).toEqual({ totalAmount: 52920, taxAmount: 3920 });
  });

  it('markTabSaved は後端が確定した税率を取り込む（顧客既定が当たった場合）', () => {
    setRow(0, { grossWeight: '1000', unitPrice: '49' });

    useSlipTabStore.getState().markTabSaved(tabId(), 5, 90005, {
      slipType: 'SALE', taxRate: 8, version: 0,
    });

    expect(cur().taxRate).toBe(8);
  });
});

describe('markTabSaved — 保存応答の金額書き戻し（M2）', () => {
  function cur() {
    const id = tabId();
    return useSlipTabStore.getState().tabs.find(t => t.id === id)!;
  }

  /** 後端 SlipItemDTO と同じ形 */
  function savedItem(over: Record<string, number | string> = {}) {
    return {
      id: 1, lineNo: 1, productId: 10, productName: '鉄スクラップ',
      grossWeight: 1005, emptyWeight: 0, dustRate: 0, dustDeduction: 0,
      weightDeduction: 0, netWeight: 1005, unitPrice: 80, amount: 80400,
      ...over,
    } as never;
  }

  it('後端が確定した明細・合計・消費税を画面へ書き戻す', () => {
    const id = tabId();
    setRow(0, { productName: '鉄スクラップ', grossWeight: '1005', unitPrice: '80' });
    expect(cur().items[0].amount).toBe('80400');   // 画面は 0% で ¥80,400

    // 後端は 5% を当てて ¥76,380 で確定していた（旧挙動）
    useSlipTabStore.getState().markTabSaved(id, 1, 90001, {
      version: 0,
      items: [savedItem({ dustDeduction: 50.25, netWeight: 954.75, amount: 76380 })],
      totalAmount: 76380,
      taxAmount: 6944,
    });

    expect(cur().items[0].amount).toBe('76380');
    expect(cur().items[0].netWeight).toBe('954.75');
    expect(cur().totalAmount).toBe(76380);
    expect(cur().taxAmount).toBe(6944);
    expect(cur().isDirty).toBe(false);
  });

  it('送信中に打ち直した行は書き戻さず、未保存扱いのまま合計を画面の行から取り直す', () => {
    const id = tabId();
    setRow(0, { productName: '鉄スクラップ', grossWeight: '1005', unitPrice: '80' });
    // 保存要求が飛んでいる間に単価を打ち替えた
    setRow(0, { unitPrice: '90' });

    useSlipTabStore.getState().markTabSaved(id, 1, 90001, {
      version: 0,
      items: [savedItem()],           // 単価80で計算された応答
      totalAmount: 80400,
      taxAmount: 7309,
    });

    expect(cur().items[0].unitPrice).toBe('90');
    expect(cur().items[0].amount).toBe('90450');   // 打ち直した値のまま
    expect(cur().totalAmount).toBe(90450);         // 後端の 80400 では塗らない
    // まだ後端に届いていない入力なので「保存済み」にしてはいけない
    expect(cur().isDirty).toBe(true);
  });

  it('items を渡さない呼び出しは従来どおり（金額に触れず isDirty=false）', () => {
    const id = tabId();
    setRow(0, { productName: '鉄スクラップ', grossWeight: '1005', unitPrice: '80' });

    useSlipTabStore.getState().markTabSaved(id, 1, 90001, { version: 2 });

    expect(cur().items[0].amount).toBe('80400');
    expect(cur().totalAmount).toBe(80400);
    expect(cur().savedSlipVersion).toBe(2);
    expect(cur().isDirty).toBe(false);
  });
});

/**
 * 取引履歴・顧客詳細から「タブを足してから /new-slip へ移る」経路の回帰。
 *
 * その日はじめて /new-slip を開くと、まだ復元が走っていない（initialized=false）ので
 * 移った先で NewSlip のマウント effect が restoreFromDraft を呼ぶ。かつてここが
 * tabs を丸ごと差し替えていたため、**足したばかりのタブが無音で消えていた**
 * （エラーもトーストも出ない。利用者はコピーできたと思っている）。
 *
 * 入口は3つあり、store 側で塞ぐと3つ同時に閉まる。
 */
describe('restoreFromDraft — 「足したばかりのタブ」を消さない（2026-08-16）', () => {
  function draftTab(o: Partial<SlipTabState> = {}): SlipTabState {
    return {
      id: 'd1', plateNo: '9012', customerName: '前の客', region: '', operatorName: '', remarks: '',
      paymentMethod: 'CASH', slipType: 'PURCHASE', items: draftItems(), totalAmount: 0, taxAmount: 0,
      isDirty: true, hasError: false, errorMessage: '', showProductSelector: null, saving: false,
      savedSlipId: null, savedSlipNo: null, savedSlipVersion: null,
      serverDraftId: null, serverDraftVersion: null,
      autoSaveStatus: 'idle', lastSavedAt: null, showPrint: false, createdAt: 0,
      slipStatus: 'INPUTTING',
      pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      ...o,
    };
  }
  /** 下書きのタブは中身入りで作る。空だと持ち越し判定に落ちて、併合しなくても通ってしまう */
  function draftItems(): SlipFormItem[] {
    const rows = Array.from({ length: 7 }, () => emptySlipFormItem());
    rows[0] = { ...rows[0], productName: '鉄くず', grossWeight: '500', unitPrice: '40' };
    return rows;
  }

  function draft(tabs: SlipTabState[], activeTabId = tabs[0].id): DraftData {
    return { tabs, activeTabId, savedAt: Date.now(), epoch: 1 };
  }

  function copySlip(over: Record<string, unknown> = {}): Slip {
    return {
      id: 7, slipNo: 90007, transactionDate: '2026-08-16', customerName: '山田商店', plateNo: '8071',
      region: '', operatorName: '', remarks: '', totalNetWeight: 1000,
      slipType: 'PURCHASE', status: 'SAVED', printedAt: null, ledgerConfirmedAt: null,
      items: [{ productName: '鉄くず', grossWeight: 1000, netWeight: 1000, unitPrice: 50, amount: 50000 }],
      ...over,
    } as unknown as Slip;
  }

  it('顧客詳細のコピー（addTabFromSlipCopy）で足したタブが復元後も残る', () => {
    useSlipTabStore.getState().addTabFromSlipCopy(copySlip());
    const copiedId = useSlipTabStore.getState().activeTabId;

    useSlipTabStore.getState().restoreFromDraft(draft([draftTab()]));

    const s = useSlipTabStore.getState();
    expect(s.tabs.map(t => t.id)).toEqual(['d1', copiedId]);
    expect(s.activeTabId).toBe(copiedId);
    expect(s.tabs.find(t => t.id === copiedId)!.customerName).toBe('山田商店');
    expect(s.tabs.find(t => t.id === copiedId)!.items[0].productName).toBe('鉄くず');
  });

  it('取引履歴の編集（addTabFromSlip）で開いたタブも残る', () => {
    useSlipTabStore.getState().addTabFromSlip(copySlip({ id: 8, slipNo: 90008 }));
    const openedId = useSlipTabStore.getState().activeTabId;

    useSlipTabStore.getState().restoreFromDraft(draft([draftTab()]));

    const s = useSlipTabStore.getState();
    expect(s.tabs.map(t => t.id)).toContain(openedId);
    expect(s.activeTabId).toBe(openedId);
    expect(s.tabs.find(t => t.id === openedId)!.savedSlipId).toBe(8);
  });

  it('取引履歴のコピー（addTabFromCopy）で足したタブも残る', () => {
    useSlipTabStore.getState().addTabFromCopy({
      customerName: '鈴木', plateNo: '3344', region: '',
    });
    const copiedId = useSlipTabStore.getState().activeTabId;

    useSlipTabStore.getState().restoreFromDraft(draft([draftTab()]));

    const s = useSlipTabStore.getState();
    expect(s.tabs.map(t => t.id)).toContain(copiedId);
    expect(s.activeTabId).toBe(copiedId);
  });

  it('下書き側のタブも失われない（コピーを残すために下書きを捨てない）', () => {
    useSlipTabStore.getState().addTabFromSlipCopy(copySlip());

    useSlipTabStore.getState().restoreFromDraft(
      draft([draftTab({ id: 'd1' }), draftTab({ id: 'd2', customerName: 'もう一人' })]));

    const s = useSlipTabStore.getState();
    expect(s.tabs.map(t => t.id).slice(0, 2)).toEqual(['d1', 'd2']);
    expect(s.tabs).toHaveLength(3);
  });

  it('何も足していない通常のリロードは今までどおり下書きだけになる', () => {
    useSlipTabStore.getState().restoreFromDraft(
      draft([draftTab({ id: 'd1' }), draftTab({ id: 'd2' })], 'd2'));

    const s = useSlipTabStore.getState();
    expect(s.tabs.map(t => t.id)).toEqual(['d1', 'd2']);
    expect(s.activeTabId).toBe('d2');
    expect(s.initialized).toBe(true);
  });
});

/**
 * T4: 新規顧客の登録番号（インボイス）欄の土台。DRAFT_EPOCH は上げていないので
 * （項目が増えるだけの変更は旧下書きと互換）、新しい空タブでは常に空文字で始まる。
 */
describe('createEmptyTab の既定値（T4: pendingInvoiceRegistration）', () => {
  it('新規タブの pendingInvoiceRegistration は空文字', () => {
    useSlipTabStore.getState().closeAllTabs();
    const s = useSlipTabStore.getState();
    const active = s.tabs.find(t => t.id === s.activeTabId)!;
    expect(active.pendingInvoiceRegistration).toBe('');
  });
});

/** 外場がその来場を削除したと分かったとき（批 2）: タブも入力も残し、札だけ変える。2 回呼んでも最初の時刻のまま */
describe('markFieldWorkDiscarded（外場で削除された来場のタブ）', () => {
  it('入力した内容を消さず、discardedAt だけを付ける（冪等）', () => {
    useSlipTabStore.getState().closeAllTabs();
    const { tabId } = useSlipTabStore.getState().openFieldWorkTab({
      workId: '00000000-0000-4000-8000-000000000001', shiftId: 's', callNumber: 2,
      plate: { number: '1234', region: '相模', class: '300', kana: 'さ' },
    });
    useSlipTabStore.getState().updateTabItem(tabId, 0, { grossWeight: '99', unitPrice: '30' });
    useSlipTabStore.getState().markFieldWorkDiscarded(tabId, 1000);
    useSlipTabStore.getState().markFieldWorkDiscarded(tabId, 2000);
    const tab = useSlipTabStore.getState().tabs.find(t => t.id === tabId)!;
    expect(tab.fieldWork?.discardedAt).toBe(1000);
    expect(tab.items[0]).toMatchObject({ grossWeight: '99', unitPrice: '30' });
    expect(tab.plateNo).toBe('1234');
    // 外場の来場ではないタブには何もしない
    const other = useSlipTabStore.getState().tabs.find(t => !t.fieldWork)?.id ?? useSlipTabStore.getState().addTab();
    useSlipTabStore.getState().markFieldWorkDiscarded(String(other), 3000);
    expect(useSlipTabStore.getState().tabs.every(t => t.fieldWork === undefined || t.id === tabId)).toBe(true);
  });
});
