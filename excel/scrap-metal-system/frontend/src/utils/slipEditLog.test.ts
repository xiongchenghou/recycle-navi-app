import { describe, it, expect } from 'vitest';
import {
  TRACKED_TAB_FIELDS, TRACKED_ITEM_FIELDS,
  diffTabContent, canCoalesce, appendEdit, pruneEdits,
  buildUndoPatch, buildRedoPatch, findUndoTarget, findRedoTarget,
  fieldLabel, formatValue, isDisplayChange, isWeightChange,
  summarizeEdit, summarizeLostItems, matchesQuery, parseFieldValue,
  toEditRow, isDestructive,
  COALESCE_IDLE_MS,
  type SlipEdit, type FieldChange, type EditKind,
} from './slipEditLog';
import { buildTabResetPatch } from './slipTabState';
import { emptySlipFormItem, type SlipTabState, type SlipFormItem } from '../types';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';
// 表示文言は locale へ移った。断言は日本語のまま守る（ja-JP の t を渡す — 既定作法）
const jaT = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);

// ─────────────────────────────────────────────────────────────
//  下ごしらえ
// ─────────────────────────────────────────────────────────────

function tab(patch: Partial<SlipTabState> = {}): SlipTabState {
  return {
    id: 'tab-1',
    plateNo: '', customerName: '', region: '', operatorName: '四本松 誠', remarks: '',
    paymentMethod: 'CASH',
    items: Array.from({ length: 7 }, () => emptySlipFormItem()),
    totalAmount: 0, taxAmount: 0,
    isDirty: false, hasError: false, errorMessage: '',
    showProductSelector: null, saving: false,
    savedSlipId: null, savedSlipNo: null, savedSlipVersion: null,
    serverDraftId: null, serverDraftVersion: null,
    autoSaveStatus: 'idle', lastSavedAt: null,
    showPrint: false, createdAt: 1_755_300_000_000,
    slipStatus: 'INPUTTING',
    pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
    ...patch,
  } as SlipTabState;
}

function item(patch: Partial<SlipFormItem> = {}): SlipFormItem {
  return { ...emptySlipFormItem(), ...patch };
}

/** 実際に打ち込まれた1枚 */
function filledTab(): SlipTabState {
  const items = Array.from({ length: 7 }, () => emptySlipFormItem());
  items[0] = item({ productId: 11, productName: '鉄くず', unit: 'kg', grossWeight: '1234.5', unitPrice: '43', netWeight: '1234.5', amount: '53083' });
  items[1] = item({ productId: 12, productName: 'タイヤ', unit: '本', grossWeight: '2', unitPrice: '11000', netWeight: '2', amount: '22000' });
  return tab({
    plateNo: '8801', customerName: '柳沢商店', customerNameKana: 'やなぎさわしょうてん',
    customerId: 42, region: '品川', remarks: '荷崩れ注意',
    items, totalAmount: 75083, taxAmount: 6826, isDirty: true,
  });
}

interface Ctx {
  at: number;
  nextId: number;
  kind?: EditKind;
  generationOf: (tabId: string) => number;
}
const CTX: Ctx = { at: 1_755_300_000_000, nextId: 1, generationOf: () => 0 };
const ctx = (patch: Partial<Ctx> = {}): Ctx => ({ ...CTX, ...patch });

/** 1回の set() をまねる（zustand と同じく新しいオブジェクトを返す） */
function apply(t: SlipTabState, patch: Partial<SlipTabState>): SlipTabState {
  return { ...t, ...patch };
}
function applyItem(t: SlipTabState, row: number, patch: Partial<SlipFormItem>): SlipTabState {
  const items = [...t.items];
  items[row] = { ...items[row], ...patch };
  return { ...t, items };
}

// ─────────────────────────────────────────────────────────────
//  追跡欄の派生
// ─────────────────────────────────────────────────────────────

describe('TRACKED_TAB_FIELDS — buildTabResetPatch から引き算して作る', () => {
  it('住所は復元できるがサーバーの選択版は履歴から復活させない', () => {
    const before = filledTab();
    before.transactionAddress = '合成 取引住所';
    before.transactionProfileChoice = {choiceRev:'choice-1',accountSelectionVersion:'account-1',identityVersion:'id-1',vehicleVersion:'vehicle-1',
      name:{source:'CUSTOM',value:'合成 取引名'},address:{source:'CUSTOM',value:'合成 取引住所'},chosenByOperatorId:1,chosenAt:'2026-10-03T12:00:00'};
    const edits = diffTabContent([before], [apply(before, buildTabResetPatch())], ctx({kind:'clear'}));
    const undo = buildUndoPatch(edits[0]);
    expect(undo.fields.transactionAddress).toBe('合成 取引住所');
    expect(undo.fields).not.toHaveProperty('transactionProfileChoice');
  });
  it('入力欄がすべて入っている', () => {
    for (const f of ['plateNo', 'customerName', 'customerNameKana', 'customerId', 'region',
      'remarks', 'paymentMethod', 'slipType', 'taxRate',
      'pendingPlateRegion', 'pendingPlateClass', 'pendingPlateKana']) {
      expect(TRACKED_TAB_FIELDS, `${f} が追跡されていない`).toContain(f);
    }
  });

  // ⚠️ ここに1つでも漏れると、復元が二重開単や他人の伝票の上書きを起こす
  it.each([
    'totalAmount', 'taxAmount', 'isDirty', 'hasError', 'errorMessage', 'counterPrintPages', 'counterGroupSave',
    'showProductSelector', 'saving', 'autoSaveStatus', 'lastSavedAt',
    'savedSlipId', 'savedSlipNo', 'savedSlipVersion', 'slipStatus',
    'serverDraftId', 'serverDraftVersion', 'clientRequestKey', 'actionsDone',
    'saleRecordState', 'customerIsSalesPartner',
    'items',
  ])('%s は追跡しない', (f) => {
    expect(TRACKED_TAB_FIELDS).not.toContain(f);
  });

  it('operatorName は buildTabResetPatch に無いので自動的に外れる（引き継ぐ欄）', () => {
    expect(Object.keys(buildTabResetPatch())).not.toContain('operatorName');
    expect(TRACKED_TAB_FIELDS).not.toContain('operatorName');
  });

  it('派生欄は明細の追跡からも外れている', () => {
    expect(TRACKED_ITEM_FIELDS).not.toContain('netWeight');
    expect(TRACKED_ITEM_FIELDS).not.toContain('dustDeduction');
  });
});

// ─────────────────────────────────────────────────────────────
//  差分
// ─────────────────────────────────────────────────────────────

describe('diffTabContent — 1回の set() を1件に切り出す', () => {
  it('総重量に1打鍵 → 1件1変更', () => {
    const a = tab();
    const b = applyItem(a, 0, { grossWeight: '1' });
    const out = diffTabContent([a], [b], ctx());
    expect(out).toHaveLength(1);
    expect(out[0].changes).toEqual([{ row: 0, field: 'grossWeight', before: '', after: '1' }]);
  });

  it('参照が同じタブは即抜け', () => {
    const a = tab();
    expect(diffTabContent([a], [a], ctx())).toHaveLength(0);
  });

  it('中身が同じなら（別オブジェクトでも）0件', () => {
    const a = filledTab();
    expect(diffTabContent([a], [{ ...a }], ctx())).toHaveLength(0);
  });
});

describe('⭐ クリア — 消えた1枚が before から完全に再構成できる', () => {
  const before = filledTab();
  const after = apply(before, buildTabResetPatch());
  const out = diffTabContent([before], [after], ctx({ kind: 'clear' }));

  it('1件にまとまる（30件の細切れにならない）', () => {
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('clear');
  });

  it('埋まっていた欄の before がすべて残る', () => {
    const byField = new Map(out[0].changes.filter(c => c.row === null).map(c => [c.field, c.before]));
    expect(byField.get('plateNo')).toBe('8801');
    expect(byField.get('customerName')).toBe('柳沢商店');
    expect(byField.get('region')).toBe('品川');
    expect(byField.get('remarks')).toBe('荷崩れ注意');
  });

  it('⭐ 重量と単価が読める — これが監視カメラの代わり', () => {
    const w = out[0].changes.find(c => c.row === 0 && c.field === 'grossWeight');
    expect(w?.before).toBe('1234.5');
    const p = out[0].changes.find(c => c.row === 0 && c.field === 'unitPrice');
    expect(p?.before).toBe('43');
    const w2 = out[0].changes.find(c => c.row === 1 && c.field === 'grossWeight');
    expect(w2?.before).toBe('2');
  });

  it('要約が伝票の形になる', () => {
    expect(summarizeLostItems(out[0]).map(x => x.text)).toEqual([
      '鉄くず 総 1234.5 kg @43',
      'タイヤ 総 2 本 @11000',
    ]);
  });

  it('派生欄（正味・ダスト引）は1件も載っていない', () => {
    expect(out[0].changes.some(c => c.field === 'netWeight')).toBe(false);
    expect(out[0].changes.some(c => c.field === 'dustDeduction')).toBe(false);
  });

  it('⚠️ 伝票・下書き・冪等キーの紐付けは changes に載らない', () => {
    for (const f of ['savedSlipId', 'savedSlipVersion', 'serverDraftId', 'clientRequestKey', 'slipStatus']) {
      expect(out[0].changes.some(c => c.field === f), `${f} が漏れている`).toBe(false);
    }
  });
});

describe('⭐ 行削除（splice で上へずれる）— 消えた行が再構成できる', () => {
  it('2行目を消すと3行目以降がずり上がるが、before から元の姿が読める', () => {
    const a = filledTab();
    const items = [...a.items];
    items.splice(0, 1);
    while (items.length < 7) items.push(emptySlipFormItem());
    const b = { ...a, items };

    const out = diffTabContent([a], [b], ctx({ kind: 'row-delete' }));
    expect(out).toHaveLength(1);
    const r0 = out[0].changes.filter(c => c.row === 0);
    // 0行目は「鉄くず 1234.5」→「アルミ缶 88.0」へ変わって見える
    expect(r0.find(c => c.field === 'grossWeight')?.before).toBe('1234.5');
    expect(r0.find(c => c.field === 'productName')?.before).toBe('鉄くず');
  });
});

describe('除外欄 — これらが動いても記録は 0 件', () => {
  it.each([
    ['operatorName', { operatorName: '別の人' }],
    ['clientRequestKey', { clientRequestKey: 'abc-123' }],
    ['actionsDone', { actionsDone: { print: 1 } }],
    ['serverDraftId', { serverDraftId: 77 }],
    ['serverDraftVersion', { serverDraftVersion: 3 }],
    ['savedSlipId', { savedSlipId: 1043 }],
    ['savedSlipNo', { savedSlipNo: 50765 }],
    ['savedSlipVersion', { savedSlipVersion: 2 }],
    ['saving', { saving: true }],
    ['autoSaveStatus', { autoSaveStatus: 'saving' }],
    ['lastSavedAt', { lastSavedAt: 123 }],
    ['hasError', { hasError: true }],
    ['errorMessage', { errorMessage: 'だめ' }],
    ['showProductSelector', { showProductSelector: 2 }],
    ['showPrint', { showPrint: true }],
    ['slipStatus', { slipStatus: 'SAVED' }],
    ['totalAmount', { totalAmount: 999 }],
    ['taxAmount', { taxAmount: 99 }],
    ['isDirty', { isDirty: true }],
    ['counterPrintPages', { counterPrintPages: [{ slipId: 1, version: 7, itemCount: 1, totalAmount: 99, taxAmount: 9 }] }],
    ['counterGroupSave', { counterGroupSave: { complete: true, fingerprint: '表示制御の検証値' } }],
    ['customerIsSalesPartner', { customerIsSalesPartner: true }],
  ])('%s', (_name, patch) => {
    const a = filledTab();
    const b = apply(a, patch as Partial<SlipTabState>);
    expect(diffTabContent([a], [b], ctx())).toHaveLength(0);
  });
});

describe('追随欄 — 親と一緒に動いたときだけ載せ、画面には出さない', () => {
  it('ふりがなだけの非同期補完は記録しない', () => {
    const a = tab({ customerName: '山田' });
    const b = apply(a, { customerNameKana: 'やまだ' });
    expect(diffTabContent([a], [b], ctx())).toHaveLength(0);
  });

  it('customerId だけの書き戻しも記録しない', () => {
    const a = tab({ customerName: '山田' });
    const b = apply(a, { customerId: 7 });
    expect(diffTabContent([a], [b], ctx())).toHaveLength(0);
  });

  it('顧客名と一緒なら載る（undo で顧客の紐付けがずれないため）が、表示はしない', () => {
    const a = tab({ customerName: '山田', customerId: 1 });
    const b = apply(a, { customerName: '鈴木', customerId: 2, customerNameKana: 'すずき' });
    const out = diffTabContent([a], [b], ctx({ kind: 'customer-select' }));
    const cid = out[0].changes.find(c => c.field === 'customerId');
    expect(cid?.before).toBe('1');
    expect(cid && isDisplayChange(cid)).toBe(false);
  });

  it('productId は品名と一緒のときだけ', () => {
    const a = tab();
    const only = applyItem(a, 0, { productId: 5 });
    expect(diffTabContent([a], [only], ctx())).toHaveLength(0);

    const both = applyItem(a, 0, { productId: 5, productName: '鉄くず' });
    const out = diffTabContent([a], [both], ctx());
    expect(out[0].changes.some(c => c.field === 'productId')).toBe(true);
  });
});

describe('金額 — 駆動欄が動いたときは計算結果なので記録しない', () => {
  it('総重量と一緒に金額が動いたら、金額は載らない', () => {
    const a = filledTab();
    const b = applyItem(a, 0, { grossWeight: '1200', netWeight: '1200', amount: '51600' });
    const out = diffTabContent([a], [b], ctx());
    expect(out[0].changes.map(c => c.field)).toEqual(['grossWeight']);
  });

  it('金額だけ動いたら本物の入力（調整行）なので載る', () => {
    const a = tab();
    const b = applyItem(a, 0, { amount: '-5000' });
    const out = diffTabContent([a], [b], ctx());
    expect(out[0].changes).toEqual([{ row: 0, field: 'amount', before: '', after: '-5000' }]);
  });
});

describe('⭐ 洪水ガード — タブ配列が丸ごと入れ替わっても偽の記録を吐かない', () => {
  // ⚠️ ここは以前**空のタブ**で書いていたため 0 件になり、経路を一度も踏んでいなかった
  //    （`hasTabContent` に弾かれていただけ）。実ブラウザで、取引履歴から伝票を開いた直後に
  //    下書き復元が挟まると「誰も閉じていないのにタブを閉じた」記録が生えるのを目視して発覚。
  //    **中身のあるタブ**で書き直す。
  it('⭐⭐ restoreFromDraft 相当（中身のあるタブが差し替わる）→ 記録 0 件', () => {
    const before = [{ ...filledTab(), id: 'old-1' }];
    const after = [{ ...filledTab(), id: 'new-1' }, tab({ id: 'new-2' })];
    const out = diffTabContent(before, after, ctx({ kind: 'draft-restore' }));
    expect(out, '下書き復元で偽の「タブを閉じた」が生えている').toHaveLength(0);
  });

  it('宣言が無ければ、中身のあるタブの消失は今までどおり記録する（本物の閉じる操作）', () => {
    const before = [{ ...filledTab(), id: 'old-1' }];
    const out = diffTabContent(before, [], ctx());
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('tab-close');
  });

  it('空タブの差し替えも 0 件（元からの挙動）', () => {
    const before = [tab({ id: 'old-1' })];
    const after = [filledTab(), tab({ id: 'new-2' })].map((t, i) => ({ ...t, id: `new-${i}` }));
    expect(diffTabContent(before, after, ctx())).toHaveLength(0);
  });

  it('addTabFromSlip 相当（満載のタブが出現）→ 0 件', () => {
    const before = [tab({ id: 'a' })];
    const after = [tab({ id: 'a' }), filledTab()];
    expect(diffTabContent(before, after, ctx())).toHaveLength(0);
  });
});

describe('タブが消えたとき', () => {
  it('内容があれば「全部が空へ動いた」1件になる', () => {
    const a = filledTab();
    const out = diffTabContent([a], [], ctx());
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('tab-close');
    expect(out[0].changes.find(c => c.row === 0 && c.field === 'grossWeight')?.before).toBe('1234.5');
    expect(out[0].changes.every(c => c.after === '')).toBe(true);
  });

  it('空のタブなら記録しない', () => {
    expect(diffTabContent([tab()], [], ctx())).toHaveLength(0);
  });

  it('下書きの紐付けは rebind として別枠で運ぶ（changes には入れない）', () => {
    const a = { ...filledTab(), serverDraftId: 77, serverDraftVersion: 3 };
    const out = diffTabContent([a], [], ctx());
    expect(out[0].rebind).toEqual({ serverDraftId: 77, serverDraftVersion: 3 });
    expect(out[0].changes.some(c => c.field === 'serverDraftId')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────
//  合流
// ─────────────────────────────────────────────────────────────

function edit(patch: Partial<SlipEdit> & { changes: FieldChange[] }): SlipEdit {
  return {
    id: 1, startedAt: 1000, at: 1000, tabId: 'tab-1', generation: 0, label: '新規伝票',
    plateNo: '', customerName: '',
    ...patch,
  };
}
const keypress = (after: string, at: number, before = '', row = 0, field = 'grossWeight'): SlipEdit =>
  edit({ id: at, startedAt: at, at, changes: [{ row, field, before, after }] });

describe('⭐ 合流 — 連打を1回の編集に畳む', () => {
  it('"1234.5" の7打鍵（200ms間隔）が1件になる', () => {
    let log: SlipEdit[] = [];
    const seq = ['1', '12', '123', '1234', '1234.', '1234.5'];
    let prev = '';
    seq.forEach((s, i) => {
      log = appendEdit(log, keypress(s, 1000 + i * 200, prev));
      prev = s;
    });
    expect(log).toHaveLength(1);
    expect(log[0].changes[0]).toEqual({ row: 0, field: 'grossWeight', before: '', after: '1234.5' });
  });

  it('⭐ 3秒空けて打ち直すと2件になり、1件目の値が読める', () => {
    let log: SlipEdit[] = [];
    log = appendEdit(log, keypress('1234.5', 1000, ''));
    log = appendEdit(log, keypress('1240', 1000 + 3000, '1234.5'));
    expect(log).toHaveLength(2);
    expect(log[0].changes[0].after).toBe('1234.5');
  });

  it('境界の両側 — 1499ms は畳み、1501ms は分ける', () => {
    const a = keypress('12', 1000, '1');
    expect(canCoalesce(a, keypress('123', 1000 + COALESCE_IDLE_MS - 1, '12'))).toBe(true);
    expect(canCoalesce(a, keypress('123', 1000 + COALESCE_IDLE_MS + 1, '12'))).toBe(false);
  });

  it('別の行・別の欄は畳まない', () => {
    const a = keypress('12', 1000, '1', 0, 'grossWeight');
    expect(canCoalesce(a, keypress('3', 1100, '', 1, 'grossWeight'))).toBe(false);
    expect(canCoalesce(a, keypress('3', 1100, '', 0, 'unitPrice'))).toBe(false);
  });

  it('別タブ・別世代は畳まない', () => {
    const a = keypress('12', 1000, '1');
    expect(canCoalesce(a, { ...keypress('123', 1100, '12'), tabId: 'other' })).toBe(false);
    expect(canCoalesce(a, { ...keypress('123', 1100, '12'), generation: 1 })).toBe(false);
  });

  it('取消済みの上には積まない', () => {
    const a = { ...keypress('12', 1000, '1'), undone: true as const };
    expect(canCoalesce(a, keypress('123', 1100, '12'))).toBe(false);
  });

  it('破壊的操作は合流の相手にならない（一覧で独立して読めないと意味がない）', () => {
    const destructive = edit({ kind: 'cell-clear', at: 1000, changes: [{ row: 0, field: 'grossWeight', before: '1234.5', after: '' }] });
    expect(canCoalesce(destructive, keypress('1', 1100, ''))).toBe(false);
    expect(canCoalesce(keypress('12', 1000, '1'), { ...destructive, at: 1100 })).toBe(false);
  });
});

describe('⭐⭐ 規則5 — 空へ向かう変更は絶対に合流しない（この機能の命門）', () => {
  it('打った直後にセルをクリアしても、打った値が履歴に残る', () => {
    let log: SlipEdit[] = [];
    log = appendEdit(log, keypress('1234.5', 1000, ''));
    // 200ms 後にセルの ✕ を押した（マウスが掠めただけでも起きる）
    log = appendEdit(log, keypress('', 1200, '1234.5'));

    expect(log).toHaveLength(2);
    expect(log[1].changes[0].before, '消える前の重量が読めない').toBe('1234.5');
  });

  it('もし合流させてしまうと before===after で捨てられ、値が消える（退行の形を明示）', () => {
    const typed = keypress('1234.5', 1000, '');
    const cleared = keypress('', 1200, '1234.5');
    // canCoalesce が false を返すからこそ、下の「捨てられる」経路に入らない
    expect(canCoalesce(typed, cleared)).toBe(false);
  });

  it('打って元に戻しただけの記録は捨てる', () => {
    let log: SlipEdit[] = [];
    log = appendEdit(log, keypress('1', 1000, ''));
    log = appendEdit(log, keypress('', 1100, '1'));
    // ↑ これは規則5で分かれるので2件
    expect(log).toHaveLength(2);

    // 一方、'12' → '1' と戻して元の '1' に一致した場合は消える
    let log2: SlipEdit[] = [];
    log2 = appendEdit(log2, keypress('12', 1000, '1'));
    log2 = appendEdit(log2, keypress('1', 1100, '12'));
    expect(log2).toHaveLength(0);
  });
});

describe('件数と期限の間引き', () => {
  it('上限を超えたら古い側から落ち、最新は残る', () => {
    let log: SlipEdit[] = [];
    for (let i = 0; i < 10; i++) log = appendEdit(log, keypress(`v${i}`, 1000 + i * 5000, ''), { limit: 4 });
    expect(log).toHaveLength(4);
    expect(log[log.length - 1].changes[0].after).toBe('v9');
  });

  it('期限切れは落ちる', () => {
    const now = 10_000_000_000;
    const old = { ...keypress('a', now - 10 * 24 * 3600 * 1000, ''), startedAt: now - 10 * 24 * 3600 * 1000 };
    const fresh = { ...keypress('b', now - 1000, ''), startedAt: now - 1000 };
    expect(pruneEdits([old, fresh], now)).toEqual([fresh]);
  });

  // 境界: 23時間は残り、25時間は落ちる（暦日で切らないことの担保）
  it('23時間前は残る / 25時間前は落ちる', () => {
    const now = 10_000_000_000;
    const h = (n: number) => ({ ...keypress(`h${n}`, now - n * 3600 * 1000, ''), startedAt: now - n * 3600 * 1000 });
    const kept = pruneEdits([h(25), h(23), h(1)], now);
    expect(kept.map(e => e.changes[0].after)).toEqual(['h23', 'h1']);
  });

  it('全部期限切れでも最新の1件は残す（「何も無い」と「読めない」を混同させない）', () => {
    const now = 10_000_000;
    const old = { ...keypress('a', 1000, ''), startedAt: 1000 };
    expect(pruneEdits([old], now)).toEqual([old]);
  });
});

// ─────────────────────────────────────────────────────────────
//  取り消し
// ─────────────────────────────────────────────────────────────

describe('⭐ 取り消しパッチ — 安全性', () => {
  const before = filledTab();
  const cleared = apply(before, buildTabResetPatch());
  const e = diffTabContent([before], [cleared], ctx({ kind: 'clear' }))[0];

  it('クリアを取り消すと、車号・顧客名・明細が戻る', () => {
    const patch = buildUndoPatch(e);
    expect(patch.fields.plateNo).toBe('8801');
    expect(patch.fields.customerName).toBe('柳沢商店');
    expect(patch.fields.customerId).toBe(42);
    const row0 = patch.items.find(i => i.row === 0)!;
    expect(row0.changes.productId).toBe(11);
    expect(row0.changes.unit).toBe('kg');
    expect(row0.changes.grossWeight).toBe('1234.5');
    expect(row0.changes.unitPrice).toBe('43');
    const row1 = patch.items.find(i => i.row === 1)!;
    expect(row1.changes.productId).toBe(12);
    expect(row1.changes.unit).toBe('本');
    expect(row1.changes.grossWeight).toBe('2');
  });

  it('⚠️⚠️ 冪等キー・伝票 id・伝票の版数を絶対に返さない', () => {
    const patch = buildUndoPatch(e, { isLatestInGeneration: true });
    const keys = Object.keys(patch.fields);
    for (const forbidden of ['clientRequestKey', 'savedSlipId', 'savedSlipNo', 'savedSlipVersion', 'slipStatus', 'actionsDone']) {
      expect(keys, `${forbidden} が復元パッチに載っている`).not.toContain(forbidden);
    }
  });

  it('下書きの紐付けは「同じ世代の最新」を取り消すときだけ戻す', () => {
    const withDraft = { ...before, serverDraftId: 77, serverDraftVersion: 3 };
    const e2 = diffTabContent([withDraft], [apply(withDraft, buildTabResetPatch())], ctx({ kind: 'clear' }))[0];

    expect(buildUndoPatch(e2, { isLatestInGeneration: true }).fields.serverDraftId).toBe(77);
    expect(buildUndoPatch(e2).fields).not.toHaveProperty('serverDraftId');
  });

  it('数値欄は数値に戻る／空欄は undefined（0 ではない）', () => {
    expect(parseFieldValue('customerId', '42')).toBe(42);
    expect(parseFieldValue('customerId', '')).toBeUndefined();
    expect(parseFieldValue('taxRate', '8')).toBe(8);
    expect(parseFieldValue('plateNo', '')).toBe('');
  });

  it('やり直しは after を書き戻す', () => {
    const patch = buildRedoPatch(e);
    expect(patch.fields.plateNo).toBe('');
    expect(patch.fields.customerName).toBe('');
  });
});

describe('取り消し / やり直しの対象選び', () => {
  const mk = (id: number, tabId = 'A', undone?: true): SlipEdit =>
    ({ ...keypress(`v${id}`, 1000 + id, ''), id, tabId, ...(undone ? { undone } : {}) });

  it('そのタブの最新の未取消を選ぶ', () => {
    const log = [mk(1), mk(2, 'B'), mk(3)];
    expect(findUndoTarget(log, 'A')?.id).toBe(3);
    expect(findUndoTarget(log, 'B')?.id).toBe(2);
  });

  it('取り消し済みは飛ばす', () => {
    const log = [mk(1), mk(2), mk(3, 'A', true)];
    expect(findUndoTarget(log, 'A')?.id).toBe(2);
  });

  it('やり直しは取り消した順の逆（末尾から連続する取消のうち最も古い）', () => {
    const log = [mk(1), mk(2, 'A', true), mk(3, 'A', true)];
    expect(findRedoTarget(log, 'A')?.id).toBe(2);
  });

  it('取り消した後に新しく打つと、やり直しは出来なくなる（記録は消さない）', () => {
    const log = [mk(1), mk(2, 'A', true), mk(3)];
    expect(findRedoTarget(log, 'A')).toBeNull();
    expect(log).toHaveLength(3);
  });

  it('何も取り消していなければ null', () => {
    expect(findRedoTarget([mk(1), mk(2)], 'A')).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────
//  表示
// ─────────────────────────────────────────────────────────────

describe('表示用の整形', () => {
  it('⭐ 追跡している欄すべてに日本語名がある（欄が増えたらここが赤くなる）', () => {
    for (const f of TRACKED_TAB_FIELDS) {
      const label = fieldLabel({ row: null, field: f, before: '', after: '' }, jaT);
      expect(label, `${f} に日本語名が無い`).not.toBe(f);
      expect(label.length).toBeGreaterThan(0);
    }
    for (const f of TRACKED_ITEM_FIELDS) {
      const label = fieldLabel({ row: 0, field: f, before: '', after: '' }, jaT);
      expect(label, `${f} に日本語名が無い`).not.toContain(f);
    }
  });

  it('明細は「N行目 欄名」', () => {
    expect(fieldLabel({ row: 0, field: 'grossWeight', before: '', after: '' }, jaT)).toBe('1行目 総重量');
  });

  it('単位を持たない単独差分では重量に単位を推測して付けない', () => {
    expect(formatValue({ row: 0, field: 'grossWeight', before: '1234.5', after: '' }, jaT)).toBe('1234.5');
    expect(formatValue({ row: 0, field: 'unitPrice', before: '43', after: '' }, jaT)).toBe('¥43');
    expect(formatValue({ row: 0, field: 'amount', before: '53083', after: '' }, jaT)).toBe('¥53,083');
    expect(formatValue({ row: null, field: 'slipType', before: 'SALE', after: '' }, jaT)).toBe('販売');
    expect(formatValue({ row: null, field: 'paymentMethod', before: 'MONTHLY', after: '' }, jaT)).toBe('月結');
  });

  it('空欄は「(空)」— 空と 0 は違う', () => {
    expect(formatValue({ row: 0, field: 'grossWeight', before: '', after: '' }, jaT)).toBe('（空）');
    expect(formatValue({ row: 0, field: 'grossWeight', before: '0', after: '' }, jaT)).toBe('0');
  });

  it('重量の絞り込み', () => {
    expect(isWeightChange({ row: 0, field: 'grossWeight', before: '', after: '' })).toBe(true);
    expect(isWeightChange({ row: 0, field: 'unitPrice', before: '', after: '' })).toBe(false);
    expect(isWeightChange({ row: null, field: 'plateNo', before: '', after: '' })).toBe(false);
  });

  it('単欄なら「欄名」と「旧 → 新」', () => {
    const e = keypress('1234.5', 1000, '');
    expect(summarizeEdit(e, jaT)).toEqual({ headline: '1行目 総重量', detail: '（空） → 1234.5' });
  });

  it('検索は車号・顧客名・値のどれでも当たる', () => {
    const before = filledTab();
    const e = diffTabContent([before], [apply(before, buildTabResetPatch())], ctx({ kind: 'clear' }))[0];
    expect(matchesQuery(e, '8801')).toBe(true);
    expect(matchesQuery(e, '柳沢')).toBe(true);
    expect(matchesQuery(e, '1234.5')).toBe(true);
    expect(matchesQuery(e, 'ありえない')).toBe(false);
    expect(matchesQuery(e, '')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────
//  一覧の行（案2 の表）
// ─────────────────────────────────────────────────────────────

describe('toEditRow — 表の1行', () => {
  const before = filledTab();
  const cleared = diffTabContent([before], [apply(before, buildTabResetPatch())], ctx({ kind: 'clear' }))[0];

  it('⭐ 消えた1枚: 車号・顧客名・品名・総重量・金額がそろう', () => {
    const r = toEditRow(cleared, jaT);
    expect(r.destructive).toBe(true);
    expect(r.plateNo).toBe('8801');
    expect(r.customerName).toBe('柳沢商店');
    expect(r.what).toBe('鉄くず');
    expect(r.grossWeight, '⭐ 総重量が出ていない').toBe('1234.5');
    expect(r.unit).toBe('kg');
    expect(r.extraItems).toBe(1);          // タイヤの分
    expect(r.amount).toBe('75083');        // 53083 + 22000（消えた明細から組み直す）
    expect(r.cause).toBe('クリア');
  });

  it('単欄の編集は欄名と値', () => {
    const a = tab({ plateNo: '8801', customerName: '柳沢商店' });
    const b = applyItem(a, 2, { grossWeight: '247.0' });
    const r = toEditRow(diffTabContent([a], [b], ctx())[0], jaT);
    expect(r.destructive).toBe(false);
    expect(r.what).toBe('3行目 総重量');
    expect(r.grossWeight).toBe('247.0');
    expect(r.amount).toBe('');
  });

  it('⭐ 重量だけ打って消えた伝票も、ちゃんと行になる（命門のケース）', () => {
    const a = tab();
    const withWeight = applyItem(a, 0, { grossWeight: '95.0' });
    const gone = diffTabContent([withWeight], [], ctx())[0];
    const r = toEditRow(gone, jaT);
    expect(r.plateNo).toBe('');
    expect(r.what).toBe('');           // 品名なし
    expect(r.grossWeight).toBe('95.0');
    expect(r.cause).toBe('タブを閉じた');
  });

  it('金額のない伝票（重量だけ）は金額欄が空', () => {
    const a = tab();
    const b = applyItem(a, 0, { grossWeight: '95.0' });
    const gone = diffTabContent([b], [], ctx())[0];
    expect(toEditRow(gone, jaT).amount).toBe('');
  });

  it('記録時点の車号・顧客名を値で持つ（あとで直しても当時の姿が残る）', () => {
    const a = filledTab();
    const b = applyItem(a, 0, { grossWeight: '1' });
    const e = diffTabContent([a], [b], ctx())[0];
    expect(e.plateNo).toBe('8801');
    expect(e.customerName).toBe('柳沢商店');
  });
});

describe('isDestructive — 一覧の既定で出す側', () => {
  it('多欄が同時に動いたもの', () => {
    const before = filledTab();
    const e = diffTabContent([before], [apply(before, buildTabResetPatch())], ctx())[0];
    expect(isDestructive(e)).toBe(true);
  });

  it('宣言のある単欄（セルのクリア）も含む', () => {
    const a = filledTab();
    const b = applyItem(a, 0, { grossWeight: '' });
    const e = diffTabContent([a], [b], ctx({ kind: 'cell-clear' }))[0];
    expect(isDestructive(e)).toBe(true);
  });

  it('ふつうの打鍵は含まない', () => {
    const a = tab();
    const b = applyItem(a, 0, { grossWeight: '1' });
    expect(isDestructive(diffTabContent([a], [b], ctx())[0])).toBe(false);
  });
});


describe('summarizeEdit: 行が多いときの要約（クリア後のトースト用・maxItems）', () => {
  const manyRows = (n: number): SlipEdit => ({
    id: 1, tabId: 't', time: 1, plateNo: '', customerName: '合成商事', kind: 'clear', lostTotal: 14050,
    changes: Array.from({ length: n }, (_, i) => ({ row: i, field: 'productName', before: `品目${i + 1}`, after: '' } as FieldChange)),
  } as unknown as SlipEdit);

  it('🔴 50 行を消しても、トーストは前 4 行＋「ほか 46 行」までで、合計金額は残る', () => {
    const { detail } = summarizeEdit(manyRows(50), jaT, 4);
    expect(detail).toContain('品目1');
    expect(detail).toContain('品目4');
    expect(detail).not.toContain('品目5 ');
    expect(detail).not.toContain('品目50');
    expect(detail).toContain('ほか 46 行');
    expect(detail).toContain('¥14,050');
  });
  it('上限以下なら全部出す（「ほか」は付かない）。maxItems を渡さない既存の呼び方は従来どおり全行', () => {
    expect(summarizeEdit(manyRows(4), jaT, 4).detail).not.toContain('ほか');
    expect(summarizeEdit(manyRows(30), jaT).detail).toContain('品目30');
  });
});
