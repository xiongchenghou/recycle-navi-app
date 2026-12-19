import { describe, it, expect } from 'vitest';
import {
  canSaveTab, buildTabResetPatch, hasTabContent, getVisualState, applySavedItems,
  planSaveAndClose, describeUnsavableTabs, getTabLabel, getTabLabelT, isSaleTab, mergeDraftIntoTabs,
  isLockedVisualState,
} from './slipTabState';
import * as slipTabState from './slipTabState';
import { emptySlipFormItem } from '../types';
import type { SlipFormItem, SlipTabState, SlipItem } from '../types';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';
const jaT = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);

function items(...overrides: Partial<SlipFormItem>[]): SlipFormItem[] {
  const rows = Array.from({ length: 7 }, () => emptySlipFormItem());
  overrides.forEach((o, i) => { rows[i] = { ...rows[i], ...o }; });
  return rows;
}

describe('canSaveTab — 保存可否の単一判定', () => {
  it('車号・顧客名・品目が揃えば ok', () => {
    const r = canSaveTab({
      plateNo: '1234',
      customerName: '山田商店',
      items: items({ productName: '鉄くず', grossWeight: '1000', unitPrice: '50' }),
    });
    expect(r.ok).toBe(true);
    expect(r.missing).toEqual([]);
  });

  it('外場が重量だけ送った行（品名未入力・裁定 141）が残れば、他の行が揃っていても 品名 が missing', () => {
    const base = { plateNo: '1234', customerName: '山田商店' };
    const named = { productName: '鉄くず', grossWeight: '1000', unitPrice: '50' };
    expect(canSaveTab({ ...base, items: items(named, { clientItemKey: 'field:r1', productName: '', grossWeight: '120.5' }) }).missing).toEqual(['品名']);
    // 品名を選べば通る・PC で打った空行や外場の空行は対象外
    expect(canSaveTab({ ...base, items: items(named, { clientItemKey: 'field:r1', productName: '銅', grossWeight: '120.5', unitPrice: '900' }) }).ok).toBe(true);
    expect(canSaveTab({ ...base, items: items(named, { productName: '', grossWeight: '120.5' }) }).ok).toBe(true);
    expect(canSaveTab({ ...base, items: items(named, { clientItemKey: 'field:r1', productName: '', grossWeight: '' }) }).ok).toBe(true);
  });

  it('車号なし → 車号が missing', () => {
    const r = canSaveTab({
      plateNo: '',
      customerName: '山田商店',
      items: items({ productName: '鉄くず', grossWeight: '1000', unitPrice: '50' }),
    });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['車号']);
  });

  it('顧客名なし → 顧客名が missing', () => {
    const r = canSaveTab({
      plateNo: '1234',
      customerName: '',
      items: items({ productName: '鉄くず', grossWeight: '1000', unitPrice: '50' }),
    });
    expect(r.missing).toEqual(['顧客名']);
  });

  it('品目行が空 → 品目が missing', () => {
    const r = canSaveTab({ plateNo: '1234', customerName: '山田商店', items: items() });
    expect(r.missing).toEqual(['品目']);
  });

  it('品名だけ・総重量なしは品目として認めない', () => {
    const r = canSaveTab({
      plateNo: '1234',
      customerName: '山田商店',
      items: items({ productName: '鉄くず' }),
    });
    expect(r.missing).toEqual(['品目']);
  });

  it('総重量だけ・品名なしも品目として認めない', () => {
    const r = canSaveTab({
      plateNo: '1234',
      customerName: '山田商店',
      items: items({ grossWeight: '1000' }),
    });
    expect(r.missing).toEqual(['品目']);
  });

  it('2行目に有効行があれば ok', () => {
    const r = canSaveTab({
      plateNo: '1234',
      customerName: '山田商店',
      items: items({}, { productName: '銅', grossWeight: '50', unitPrice: '1200' }),
    });
    expect(r.ok).toBe(true);
  });

  it('全部欠けていれば missing は3件（表示順: 車号→顧客名→品目）', () => {
    const r = canSaveTab({ plateNo: '', customerName: '', items: items() });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['車号', '顧客名', '品目']);
  });

  it('入力者(operatorName)は保存条件に含めない', () => {
    // TabBar はかつて operatorName を要求していたが、実際の保存条件には無い
    const r = canSaveTab({
      plateNo: '1234',
      customerName: '山田商店',
      items: items({ productName: '鉄くず', grossWeight: '1000', unitPrice: '50' }),
    });
    expect(r.ok).toBe(true);
  });
});

/**
 * V18 下書き: canSaveTab は「伝票として確定できるか」の判定であり、
 * 保存できるかではなくなった。ok=false でも下書きとして保存される。
 */
describe('canSaveTab — 下書き分岐の入口として', () => {
  const items = (productName = '', grossWeight = '', unitPrice = '') => [
    { productId: undefined, productName, grossWeight, emptyWeight: '', dustRate: '',
      dustDeduction: '', weightDeduction: '', netWeight: '', unitPrice, amount: '' },
  ];

  it('車が来ただけ（車号のみ）→ 確定はできないが、不足は車号以外の2つ', () => {
    const r = canSaveTab({ plateNo: '8071', customerName: '', items: items() });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['顧客名', '品目']);
  });

  it('計量と値決めまで終わった（車号＋品目、顧客名は後で聞く）→ 不足は顧客名だけ', () => {
    const r = canSaveTab({ plateNo: '8071', customerName: '', items: items('鉄くず', '100', '50') });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['顧客名']);
  });

  it('全部揃えば確定できる（下書きではなく伝票になる）', () => {
    const r = canSaveTab({ plateNo: '8071', customerName: '山口', items: items('鉄くず', '100', '50') });
    expect(r.ok).toBe(true);
    expect(r.missing).toEqual([]);
  });

  it('🔴 品名と重量があっても単価が無い行は品目として数えない（大王 09-27「有品名、有重量、有金额」）', () => {
    const r = canSaveTab({ plateNo: '8071', customerName: '山口', items: items('鉄くず', '100') });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['品目']);
  });

  it('品名だけで重量が無い行は品目として数えない（計量前）', () => {
    const r = canSaveTab({ plateNo: '8071', customerName: '山口', items: items('鉄くず', '') });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['品目']);
  });
});

describe('buildTabResetPatch — クリア／タブリセットで消す欄', () => {
  it('下書きの紐付けを外す — 残すと次の車が前の車の下書きを上書き／削除する', () => {
    const patch = buildTabResetPatch();
    expect(patch.serverDraftId).toBeNull();
    expect(patch.serverDraftVersion).toBeNull();
  });

  it('伝票の紐付けと状態も落とす（楽観ロックの版数を含む）', () => {
    const patch = buildTabResetPatch();
    expect(patch.savedSlipId).toBeNull();
    expect(patch.savedSlipNo).toBeNull();
    expect(patch.savedSlipVersion).toBeNull();
    expect(patch.slipStatus).toBe('INPUTTING');
  });

  it('前の車の車牌詳細と実行済みカウントを持ち越さない', () => {
    const patch = buildTabResetPatch();
    expect(patch.pendingPlateRegion).toBe('');
    expect(patch.pendingPlateClass).toBe('');
    expect(patch.pendingPlateKana).toBe('');
    expect(patch.actionsDone).toBeUndefined();
  });

  it('前の販売伝票の計上表示状態を次の伝票へ持ち越さない', () => {
    expect('saleRecordState' in buildTabResetPatch()).toBe(true);
    expect((buildTabResetPatch() as unknown as { saleRecordState?: string }).saleRecordState).toBeUndefined();
  });

  it('前の車の二回計量の回数（待ちの回・来店中の時刻・来店済みの回数）を次の客へ持ち越さない（345）', () => {
    const patch = buildTabResetPatch() as Partial<SlipTabState>;
    for (const key of ['weighRound', 'visitAt', 'visitsDone'] as const) {
      expect(key in patch).toBe(true);
      expect(patch[key]).toBeUndefined();
    }
  });

  it('入力者は消さない（同じ人が続けて打つため）', () => {
    expect('operatorName' in buildTabResetPatch()).toBe(false);
  });

  it('税率(V25)を持ち越さない — 前の車の 8% で次の車の消費税が計算される', () => {
    // undefined = 「画面は税率を指定していない」= 後端が 顧客既定→会社既定 を当てる状態。
    // 残すと SlipForm が taxRate を明示送信するので、相手が変わっても古い率が既定を
    // 上書きし続ける。しかも保存応答で仕入でも 10 が焼き付くため、消さない限り
    // 一度保存したタブは二度と「指定なし」に戻れない
    const patch = buildTabResetPatch();
    expect('taxRate' in patch).toBe(true);
    expect(patch.taxRate).toBeUndefined();
  });

  it('明細は7行の空行に戻る', () => {
    const patch = buildTabResetPatch();
    expect(patch.items).toHaveLength(7);
    expect(patch.items!.every(it => it.productName === '' && it.grossWeight === '')).toBe(true);
  });

  it('呼ぶたびに別の配列を返す（タブ同士で明細を共有しない）', () => {
    expect(buildTabResetPatch().items).not.toBe(buildTabResetPatch().items);
  });
});

describe('hasTabContent — 確認ダイアログを出すかの判定', () => {
  const empty = { plateNo: '', customerName: '', remarks: '', items: items() };

  it('空タブは確認なしでクリアしてよい', () => {
    expect(hasTabContent(empty)).toBe(false);
  });

  it('車号だけでも確認する（計量前の車が黙って消える）', () => {
    expect(hasTabContent({ ...empty, plateNo: '8071' })).toBe(true);
  });

  it('顧客名だけでも確認する', () => {
    expect(hasTabContent({ ...empty, customerName: '山口' })).toBe(true);
  });

  it('備考だけでも確認する', () => {
    expect(hasTabContent({ ...empty, remarks: '積み直し' })).toBe(true);
  });

  it('総重量だけの行（品名未入力）でも確認する', () => {
    expect(hasTabContent({ ...empty, items: items({ grossWeight: '1000' }) })).toBe(true);
  });

  it('皮重だけの行でも確認する', () => {
    expect(hasTabContent({ ...empty, items: items({ emptyWeight: '200' }) })).toBe(true);
  });
});

describe('getVisualState — 下書き紐付きタブの見え方', () => {
  function tab(o: Partial<SlipTabState> = {}): SlipTabState {
    return {
      id: 't1', plateNo: '', customerName: '', region: '', operatorName: '', remarks: '',
      paymentMethod: 'CASH', items: items(), totalAmount: 0, taxAmount: 0,
      isDirty: false, hasError: false, errorMessage: '', showProductSelector: null, saving: false,
      savedSlipId: null, savedSlipNo: null, savedSlipVersion: null,
      serverDraftId: null, serverDraftVersion: null,
      autoSaveStatus: 'idle', lastSavedAt: null, showPrint: false, createdAt: 0,
      slipStatus: 'INPUTTING',
      pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      ...o,
    };
  }

  it('下書き保存済み（未変更）は「下書き」— サーバーに在り、閉じても失われない', () => {
    expect(getVisualState(tab({ plateNo: '8071', serverDraftId: 12 }))).toBe('drafted');
  });

  it('下書きに未反映の変更がある間は「下書き」に落とさない（保存を催促し続ける）', () => {
    expect(getVisualState(tab({ plateNo: '8071', serverDraftId: 12, isDirty: true }))).toBe('partial');
    expect(getVisualState(tab({
      plateNo: '8071', customerName: '山口', serverDraftId: 12, isDirty: true,
      items: items({ productName: '鉄くず', grossWeight: '100', unitPrice: '50' }),
    }))).toBe('ready');
  });

  it('伝票になったタブは下書きより伝票の状態を優先する', () => {
    expect(getVisualState(tab({ serverDraftId: 12, savedSlipId: 5, slipStatus: 'SAVED' }))).toBe('saved');
    expect(getVisualState(tab({ serverDraftId: 12, savedSlipId: 5, slipStatus: 'PRINTED' }))).toBe('printed');
    expect(getVisualState(tab({ serverDraftId: 12, savedSlipId: 5, slipStatus: 'LEDGER_CONFIRMED' }))).toBe('confirmed');
  });

  it('紐付けの無い入力途中は従来どおり「入力中」', () => {
    expect(getVisualState(tab({ plateNo: '8071' }))).toBe('partial');
  });

  it('空タブは empty のまま', () => {
    expect(getVisualState(tab())).toBe('empty');
  });
});

describe('getVisualState — 完了伝票の買い／売り状態', () => {
  function lockedTab(overrides: Record<string, unknown>): SlipTabState {
    return {
      id: 'locked', plateNo: '1001', customerName: '東都金属', region: '', operatorName: '', remarks: '',
      paymentMethod: 'CASH', items: items(), totalAmount: 350000, taxAmount: 31818,
      isDirty: true, hasError: false, errorMessage: '', showProductSelector: null, saving: false,
      savedSlipId: 99, savedSlipNo: 990701, savedSlipVersion: 1,
      serverDraftId: null, serverDraftVersion: null,
      autoSaveStatus: 'idle', lastSavedAt: null, showPrint: false, createdAt: 0,
      slipStatus: 'PRINTED',
      pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      ...overrides,
    } as unknown as SlipTabState;
  }

  it.each([
    ['仕入の印刷済', { slipType: 'PURCHASE', slipStatus: 'PRINTED' }, 'printed'],
    ['仕入の記入済', { slipType: 'PURCHASE', slipStatus: 'LEDGER_CONFIRMED' }, 'confirmed'],
    ['販売の未計上', { slipType: 'SALE', slipStatus: 'PRINTED', saleRecordState: 'unconfirmed' }, 'saleUnconfirmed'],
    ['販売の計上済', { slipType: 'SALE', slipStatus: 'PRINTED', saleRecordState: 'confirmed' }, 'saleConfirmed'],
    ['旧タブの販売（計上状態不明）', { slipType: 'SALE', slipStatus: 'PRINTED' }, 'printed'],
  ])('%s は %s', (_name, overrides, expected) => {
    const visual = getVisualState(lockedTab(overrides));
    expect(visual).toBe(expected);
    expect(isLockedVisualState(visual)).toBe(true);
  });

  it('作廃は販売の計上状態より優先される', () => {
    expect(getVisualState(lockedTab({
      slipType: 'SALE', slipStatus: 'VOID', saleRecordState: 'confirmed',
    }))).toBe('void');
  });
});

describe('getLockedStateFace — タブ・上部状態・中央印章の共通表示', () => {
  const getFace = (slipTabState as unknown as {
    getLockedStateFace?: (state: string) => {
      stampLabel: string;
      statusLabel: string;
      tabLabel: string;
      longStamp: boolean;
    } | null;
  }).getLockedStateFace;

  it('5つのロック状態に画面ごとの正しい文言を返す', () => {
    expect(getFace, '共通のロック状態表示関数が必要').toBeTypeOf('function');
    if (!getFace) return;

    expect([
      'printed', 'confirmed', 'saleUnconfirmed', 'saleConfirmed', 'void',
    ].map(state => getFace(state))).toEqual([
      { stampLabel: '印刷済', statusLabel: '印刷済', tabLabel: '✓ 印刷済', longStamp: false },
      { stampLabel: '記入済', statusLabel: '✓ 記入済', tabLabel: '✓ 記入済', longStamp: false },
      { stampLabel: '印刷済・未計上', statusLabel: '印刷済・未計上', tabLabel: '印刷済・未計上', longStamp: true },
      { stampLabel: '計上済', statusLabel: '✓ 計上済', tabLabel: '✓ 計上済', longStamp: false },
      { stampLabel: '作　廃', statusLabel: '✕ 作廃', tabLabel: '✕ 作廃', longStamp: false },
    ]);
  });

  it('編集可能な状態には中央印章の顔を返さない', () => {
    expect(getFace, '共通のロック状態表示関数が必要').toBeTypeOf('function');
    if (!getFace) return;
    expect(getFace('saved')).toBeNull();
    expect(getFace('modified')).toBeNull();
  });
});

describe('getLockedToolbarActions — ロック後の操作行列', () => {
  const getActions = (slipTabState as unknown as {
    getLockedToolbarActions?: (tab: SlipTabState) => {
      primary: 'payment' | 'saleRecord' | 'payLater' | null;
      editReturn: boolean;
      voidTransaction: boolean;
    };
  }).getLockedToolbarActions;

  function locked(overrides: Record<string, unknown>): SlipTabState {
    return {
      id: 'locked-actions', plateNo: '1001', customerName: '東都金属', region: '', operatorName: '', remarks: '',
      paymentMethod: 'CASH', items: items(), totalAmount: 350000, taxAmount: 31818,
      isDirty: true, hasError: false, errorMessage: '', showProductSelector: null, saving: false,
      savedSlipId: 99, savedSlipNo: 990701, savedSlipVersion: 1,
      serverDraftId: null, serverDraftVersion: null,
      autoSaveStatus: 'idle', lastSavedAt: null, showPrint: false, createdAt: 0,
      slipStatus: 'PRINTED', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      ...overrides,
    } as unknown as SlipTabState;
  }

  it('買い・売り・記入済・作廃を混同しない', () => {
    expect(getActions, 'ロック状態の操作を一箇所で決める関数が必要').toBeTypeOf('function');
    if (!getActions) return;
    expect(getActions(locked({ slipType: 'PURCHASE' })))
      .toEqual({ primary: 'payment', editReturn: true, voidTransaction: false });
    expect(getActions(locked({ slipType: 'SALE', saleRecordState: 'unconfirmed' })))
      .toEqual({ primary: 'saleRecord', editReturn: true, voidTransaction: false });
    expect(getActions(locked({ slipType: 'SALE', saleRecordState: 'confirmed' })))
      .toEqual({ primary: null, editReturn: true, voidTransaction: false });
    expect(getActions(locked({ slipType: 'SALE' })))
      .toEqual({ primary: null, editReturn: true, voidTransaction: false });
    // 記入済みも「編集に戻す」が出る（大王 2026-12-20・08-09「作廃だけ」を覆す）
    expect(getActions(locked({ slipStatus: 'LEDGER_CONFIRMED', slipType: 'PURCHASE' })))
      .toEqual({ primary: null, editReturn: true, voidTransaction: true });
    expect(getActions(locked({ slipStatus: 'VOID', slipType: 'SALE', saleRecordState: 'confirmed' })))
      .toEqual({ primary: null, editReturn: false, voidTransaction: false });
  });

  it('後日払いの刷った伝票は「記入」ではなく「支払う」（出納帳へは払った日に入る）', () => {
    if (!getActions) return;
    expect(getActions(locked({ slipType: 'PURCHASE', paymentMethod: 'PAY_LATER' })))
      .toEqual({ primary: 'payLater', editReturn: true, voidTransaction: false });
    // 払った後（記入済）は他の現金伝票と同じ
    expect(getActions(locked({ slipStatus: 'LEDGER_CONFIRMED', slipType: 'PURCHASE', paymentMethod: 'PAY_LATER' })))
      .toEqual({ primary: null, editReturn: true, voidTransaction: true });
  });
});

describe('販売状態補完と編集復帰文案', () => {
  const needsHydration = (slipTabState as unknown as {
    needsSaleRecordHydration?: (tab: SlipTabState) => boolean;
  }).needsSaleRecordHydration;
  const getMessage = (slipTabState as unknown as {
    getEditReturnMessage?: (tab: SlipTabState) => string;
  }).getEditReturnMessage;

  const base = {
    id: 'legacy', slipType: 'SALE', slipStatus: 'PRINTED', savedSlipId: 99,
  } as unknown as SlipTabState;

  it('販売・印刷済・状態不明・保存済IDありだけを補完対象にする', () => {
    expect(needsHydration, '旧タブを安全に選ぶ関数が必要').toBeTypeOf('function');
    if (!needsHydration) return;
    expect(needsHydration(base)).toBe(true);
    expect(needsHydration({ ...base, saleRecordState: 'unconfirmed' })).toBe(false);
    expect(needsHydration({ ...base, slipType: 'PURCHASE' })).toBe(false);
    expect(needsHydration({ ...base, slipStatus: 'SAVED' })).toBe(false);
    expect(needsHydration({ ...base, savedSlipId: null })).toBe(false);
  });

  it('編集へ戻した後の業務上の意味を買い・売りで明示する', () => {
    expect(getMessage, '取引区分別の確認文案が必要').toBeTypeOf('function');
    if (!getMessage) return;
    expect(getMessage({ ...base, slipType: 'PURCHASE' })).toContain('出納帳へ記入');
    expect(getMessage({ ...base, saleRecordState: 'confirmed' })).toContain('計上済みの状態はそのまま維持');
    expect(getMessage({ ...base, saleRecordState: 'unconfirmed' })).toContain('未計上の状態はそのまま維持');
    expect(getMessage(base)).toContain('計上状態はそのまま維持');
  });
});

describe('販売計上 API の結果判定', () => {
  const confirmsState = (slipTabState as unknown as {
    confirmsSaleRecordState?: (status: string | undefined) => boolean;
  }).confirmsSaleRecordState;

  it.each([
    ['CREATED', true],
    ['ALREADY_CONFIRMED', true],
    ['NOT_SALE', false],
    ['VOID_NOT_ALLOWED', false],
    ['NOT_FOUND', false],
    [undefined, false],
  ])('%s => %s', (status, expected) => {
    expect(confirmsState, '200応答でも業務結果を判定する共通関数が必要').toBeTypeOf('function');
    if (!confirmsState) return;
    expect(confirmsState(status)).toBe(expected);
  });
});

describe('applySavedItems — 保存応答の書き戻し（M2）', () => {
  /** 後端 SlipItemDTO と同じ形。lineNo は送信順（1始まり） */
  function savedItem(over: Partial<SlipItem> = {}): SlipItem {
    return {
      id: 1, lineNo: 1, productId: 10, productName: '鉄スクラップ',
      grossWeight: 1005, emptyWeight: 0, dustRate: 0, dustDeduction: 0,
      weightDeduction: 0, netWeight: 1005, unitPrice: 80, amount: 80400,
      ...over,
    };
  }

  it('画面より少ない額で確定していたら、明細の金額を後端の額で上書きする', () => {
    const rows = items({
      productName: '鉄スクラップ', grossWeight: '1005', unitPrice: '80',
      netWeight: '1005', amount: '80400',
    });
    // 後端が 5% を当てて ¥76,380 で確定していた場合（旧挙動の再現）
    const r = applySavedItems(rows, [savedItem({
      dustRate: 0, dustDeduction: 50.25, netWeight: 954.75, amount: 76380,
    })]);

    expect(r.complete).toBe(true);
    expect(r.items[0].dustDeduction).toBe('50.25');
    expect(r.items[0].netWeight).toBe('954.75');
    expect(r.items[0].amount).toBe('76380');
  });

  it('空行を飛ばして、送った行だけに順番どおり対応付ける', () => {
    // 1行目は空、2行目だけ入力されている — 応答の1件目は 2行目に入らなければならない
    const rows = items({}, {
      productName: '銅線', grossWeight: '100', unitPrice: '1200',
      netWeight: '100', amount: '120000',
    });
    const r = applySavedItems(rows, [savedItem({
      productName: '銅線', grossWeight: 100, unitPrice: 1200,
      netWeight: 100, amount: 119000,
    })]);

    expect(r.complete).toBe(true);
    expect(r.items[0].amount).toBe('');       // 空行は触らない
    expect(r.items[1].amount).toBe('119000');
  });

  it('送信中に打ち直された行は書き戻さず、complete=false を返す', () => {
    // 応答は単価80で計算されているが、画面は既に90に打ち替わっている
    const rows = items({
      productName: '鉄スクラップ', grossWeight: '1005', unitPrice: '90',
      netWeight: '1005', amount: '90450',
    });
    const r = applySavedItems(rows, [savedItem({ unitPrice: 80, amount: 80400 })]);

    expect(r.complete).toBe(false);
    expect(r.items[0].unitPrice).toBe('90');   // 入力中の値は壊さない
    expect(r.items[0].amount).toBe('90450');
  });

  it('応答の明細数が送った行数と合わなければ complete=false', () => {
    const rows = items(
      { productName: '鉄スクラップ', grossWeight: '1005', unitPrice: '80' },
      { productName: '銅線', grossWeight: '100', unitPrice: '1200' },
    );
    const r = applySavedItems(rows, [savedItem()]);   // 1件しか返ってこない

    expect(r.complete).toBe(false);
  });

  it('ダスト引0 の欄は空文字・単価のある行の金額は 0 でも出す', () => {
    // 単価の無い行はもう送らない（isUnpricedItem）ので、金額 0 は「単価はあるが正味 0」の行で作る
    const rows = items({ productName: '雑品', grossWeight: '100', emptyWeight: '100', unitPrice: '50' });
    const r = applySavedItems(rows, [savedItem({
      productName: '雑品', grossWeight: 100, emptyWeight: 100, unitPrice: 50,
      dustRate: 0, dustDeduction: 0, netWeight: 0, amount: 0,
    })]);

    expect(r.items[0].dustDeduction).toBe('');
    expect(r.items[0].unitPrice).toBe('50');
    expect(r.items[0].amount).toBe('0');
  });
});

/**
 * M5: 店じまいの「保存して閉じる」が、保存できないタブを黙って捨てていた。
 * 現場の入力順は「車が来る → 計量 → 値決め → 最後に相手先」なので、
 * 一括クローズには必ず「計量済み・顧客名だけ空」が混ざる。
 */
describe('planSaveAndClose — 「保存して閉じる」の事前検査', () => {
  function mkTab(o: Partial<SlipTabState> = {}): SlipTabState {
    return {
      id: 't', plateNo: '', customerName: '', region: '', operatorName: '', remarks: '',
      paymentMethod: 'CASH', items: items(), totalAmount: 0, taxAmount: 0,
      isDirty: true, hasError: false, errorMessage: '', showProductSelector: null, saving: false,
      savedSlipId: null, savedSlipNo: null, savedSlipVersion: null,
      serverDraftId: null, serverDraftVersion: null,
      autoSaveStatus: 'idle', lastSavedAt: null, showPrint: false, createdAt: 0,
      slipStatus: 'INPUTTING',
      pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      ...o,
    };
  }
  const weighed = (o: Partial<SlipTabState> = {}) => mkTab({
    plateNo: '8071', customerName: '山口',
    items: items({ productName: '鉄くず', grossWeight: '1000', unitPrice: '50' }),
    ...o,
  });

  it('全部揃っていれば全タブが savable、unsavable は空', () => {
    const r = planSaveAndClose([weighed({ id: 'a' }), weighed({ id: 'b' })]);
    expect(r.savable.map(t => t.id)).toEqual(['a', 'b']);
    expect(r.unsavable).toEqual([]);
  });

  it('計量済みで顧客名だけ空のタブを拾う（黙って捨てられていた1枚）', () => {
    const r = planSaveAndClose([
      weighed({ id: 'a' }),
      weighed({ id: 'b', customerName: '' }),
    ]);
    expect(r.savable.map(t => t.id)).toEqual(['a']);
    expect(r.unsavable).toHaveLength(1);
    expect(r.unsavable[0].tab.id).toBe('b');
    expect(r.unsavable[0].missing).toEqual(['顧客名']);
  });

  it('入力者が入っていても車号が無ければ確定できない（旧判定は車号を見ていなかった）', () => {
    const r = planSaveAndClose([weighed({ id: 'a', plateNo: '', operatorName: '田中' })]);
    expect(r.savable).toEqual([]);
    expect(r.unsavable[0].missing).toEqual(['車号']);
  });

  it('入力者が空でも他が揃えば確定できる（旧判定は入力者を要求していた）', () => {
    const r = planSaveAndClose([weighed({ id: 'a', operatorName: '' })]);
    expect(r.savable.map(t => t.id)).toEqual(['a']);
  });

  it('閉じる対象が空なら両方空（single/others/all のどの経路でも落ちない）', () => {
    expect(planSaveAndClose([])).toEqual({ savable: [], unsavable: [] });
  });

  it('保存できないタブが複数あれば全部数える（1枚しか報告しない、は不可）', () => {
    const r = planSaveAndClose([
      weighed({ id: 'a', customerName: '' }),
      weighed({ id: 'b' }),
      weighed({ id: 'c', plateNo: '', customerName: '' }),
    ]);
    expect(r.unsavable.map(u => u.tab.id)).toEqual(['a', 'c']);
  });
});

describe('describeUnsavableTabs / getTabLabel — どのタブが何故かを画面に出す', () => {
  function mkTab(o: Partial<SlipTabState> = {}): SlipTabState {
    return {
      id: 't', plateNo: '', customerName: '', region: '', operatorName: '', remarks: '',
      paymentMethod: 'CASH', items: items(), totalAmount: 0, taxAmount: 0,
      isDirty: true, hasError: false, errorMessage: '', showProductSelector: null, saving: false,
      savedSlipId: null, savedSlipNo: null, savedSlipVersion: null,
      serverDraftId: null, serverDraftVersion: null,
      autoSaveStatus: 'idle', lastSavedAt: null, showPrint: false, createdAt: 0,
      slipStatus: 'INPUTTING',
      pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      ...o,
    };
  }

  it('タブ名と不足欄を並べる', () => {
    const text = describeUnsavableTabs([
      { tab: mkTab({ plateNo: '8071' }), missing: ['顧客名', '品目'] },
    ], jaT);
    expect(text).toBe('車号 8071（未入力：顧客名・品目）');
  });

  it('複数枚は区切って並べる（何枚あるか読み取れる）', () => {
    const text = describeUnsavableTabs([
      { tab: mkTab({ plateNo: '8071' }), missing: ['顧客名'] },
      { tab: mkTab({ customerName: '山口' }), missing: ['車号'] },
    ], jaT);
    expect(text).toBe('車号 8071（未入力：顧客名） / 山口（未入力：車号）');
  });

  it('車号と顧客名の有無でタブ名が変わる', () => {
    expect(getTabLabel({ plateNo: '8071', customerName: '山口' })).toBe('8071 山口');
    expect(getTabLabel({ plateNo: '', customerName: '山口' })).toBe('山口');
    expect(getTabLabel({ plateNo: '8071', customerName: '' })).toBe('車号 8071');
    expect(getTabLabel({ plateNo: '', customerName: '' })).toBe('新規伝票');
  });

  it('名前が無い車号だけのタブは、画面の名前に車牌の詳細を足す（記録用の getTabLabel は変えない）', () => {
    const detail = { pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ' };
    expect(getTabLabelT({ plateNo: '12', customerName: '', ...detail }, jaT)).toBe('車号 12 湘南 432 せ');
    expect(getTabLabelT({ plateNo: '12', customerName: '' }, jaT)).toBe('車号 12');
    expect(getTabLabelT({ plateNo: '12', customerName: '山口', ...detail }, jaT)).toBe('12 山口');
    expect(getTabLabel({ plateNo: '12', customerName: '', ...detail } as never)).toBe('車号 12');
  });
});

describe('isSaleTab — 取引の向き（F8-B1）', () => {
  it('slipType が SALE なら true', () => {
    expect(isSaleTab({ slipType: 'SALE' })).toBe(true);
  });

  it('PURCHASE なら false', () => {
    expect(isSaleTab({ slipType: 'PURCHASE' })).toBe(false);
  });

  it('未設定は仕入扱い（既定値）', () => {
    expect(isSaleTab({ slipType: undefined })).toBe(false);
    expect(isSaleTab({})).toBe(false);
  });
});

/**
 * 「タブを足した直後に下書きが復元される」経路の併合。
 *
 * 取引履歴の コピー/編集 は、タブを足してから /new-slip へ移る。初回訪問では
 * まだ復元が走っていない（initialized=false）ので、移った先で復元が動く。
 * 復元が tabs を丸ごと差し替えると、足したばかりのタブが無音で消えていた。
 */
describe('mergeDraftIntoTabs — 復元と「足したばかりのタブ」の併合', () => {
  function mkTab(o: Partial<SlipTabState> = {}): SlipTabState {
    return {
      id: 't', plateNo: '', customerName: '', region: '', operatorName: '', remarks: '',
      paymentMethod: 'CASH', items: items(), totalAmount: 0, taxAmount: 0,
      isDirty: false, hasError: false, errorMessage: '', showProductSelector: null, saving: false,
      savedSlipId: null, savedSlipNo: null, savedSlipVersion: null,
      serverDraftId: null, serverDraftVersion: null,
      autoSaveStatus: 'idle', lastSavedAt: null, showPrint: false, createdAt: 0,
      slipStatus: 'INPUTTING',
      pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      ...o,
    };
  }
  /**
   * 中身のあるタブ。空タブは hasTabContent に落とされて持ち越されないので、
   * これで作らないと「併合しなくても通るテスト」になる（過去に空振りした守衛と同じ形）。
   */
  const filled = (o: Partial<SlipTabState> = {}) => mkTab({
    plateNo: '8071', customerName: '山口',
    items: items({ productName: '鉄くず', grossWeight: '1000', unitPrice: '50' }),
    ...o,
  });

  it('コピーしたタブを下書きの後ろに残し、選ばれたままにする', () => {
    const r = mergeDraftIntoTabs({
      draftTabs: [filled({ id: 'd1' })],
      draftActiveTabId: 'd1',
      currentTabs: [mkTab({ id: 'blank' }), filled({ id: 'copied', customerName: '田中' })],
      currentActiveTabId: 'copied',
    });

    expect(r.tabs.map(t => t.id)).toEqual(['d1', 'copied']);
    expect(r.tabOrder).toEqual(['d1', 'copied']);
    expect(r.activeTabId).toBe('copied');
  });

  it('中身のない初期タブは持ち越さない（通常のリロードは下書きだけになる）', () => {
    const r = mergeDraftIntoTabs({
      draftTabs: [filled({ id: 'd1' }), filled({ id: 'd2' })],
      draftActiveTabId: 'd2',
      currentTabs: [mkTab({ id: 'blank' })],
      currentActiveTabId: 'blank',
    });

    expect(r.tabs.map(t => t.id)).toEqual(['d1', 'd2']);
    expect(r.activeTabId).toBe('d2');
  });

  it('同じ id は手元側を残す（デバウンスが取りこぼした最後の入力を巻き戻さない）', () => {
    // 下書きは1秒デバウンスで書かれる。画面を離れると保留中の保存は取り消されるので、
    // localStorage の側が古い。同じタブなら手元の方が必ず新しい。
    const r = mergeDraftIntoTabs({
      draftTabs: [filled({ id: 'x', remarks: '' })],
      draftActiveTabId: 'x',
      currentTabs: [filled({ id: 'x', remarks: '書きかけ' })],
      currentActiveTabId: 'x',
    });

    expect(r.tabs).toHaveLength(1);
    expect(r.tabs[0].remarks).toBe('書きかけ');
  });

  it('同じ伝票が下書き側にも在れば1枚にまとめ、下書き側の未保存の書き込みを残す', () => {
    // 大王裁定 2026-08-16: 同じ伝票を2枚同時に編集させない。
    const r = mergeDraftIntoTabs({
      draftTabs: [filled({ id: 'd1', savedSlipId: 123, remarks: '昨日の書きかけ', isDirty: true })],
      draftActiveTabId: 'd1',
      currentTabs: [filled({ id: 'opened', savedSlipId: 123, remarks: '' })],
      currentActiveTabId: 'opened',
    });

    expect(r.tabs.map(t => t.id)).toEqual(['d1']);
    expect(r.tabs[0].remarks).toBe('昨日の書きかけ');
    // 利用者はいま「その伝票を開け」と言ったので、まとめた先を選んでおく
    expect(r.activeTabId).toBe('d1');
  });

  it('savedSlipId を持たないコピー同士は別物として2枚残す', () => {
    // コピーは新しい伝票。同じ伝票から2枚コピーするのは正当な操作
    const r = mergeDraftIntoTabs({
      draftTabs: [filled({ id: 'd1', savedSlipId: null })],
      draftActiveTabId: 'd1',
      currentTabs: [filled({ id: 'copied', savedSlipId: null })],
      currentActiveTabId: 'copied',
    });

    expect(r.tabs.map(t => t.id)).toEqual(['d1', 'copied']);
  });

  it('選ばれていたタブが下書きから消えていたら先頭へ寄せる（空白画面を出さない）', () => {
    const r = mergeDraftIntoTabs({
      draftTabs: [filled({ id: 'd1' })],
      draftActiveTabId: 'nonexistent',
      currentTabs: [mkTab({ id: 'blank' })],
      currentActiveTabId: 'blank',
    });

    expect(r.activeTabId).toBe('d1');
  });
});


describe('PC の明示選択の印はタブのリセットで消える（Q-20261007-06・A の P2）', () => {
  it('buildTabResetPatch は operatorPickedCustomerId を明示的に undefined にする（キーが在ること）', async () => {
    const { buildTabResetPatch } = await import('./slipTabState');
    const patch = buildTabResetPatch();
    expect('operatorPickedCustomerId' in patch).toBe(true);
    expect(patch.operatorPickedCustomerId).toBeUndefined();
  });
});

describe('needsReturnedFieldCloseConfirmation — 外場へ戻したまま閉じるときの二問目（大王問答卡「PC 没手改就只问一次」）', () => {
  const base = (o: Partial<SlipTabState> = {}): SlipTabState => ({
    id: 't1', plateNo: '5678', customerName: '', region: '', operatorName: '', remarks: '',
    paymentMethod: 'CASH', items: items(), totalAmount: 0, taxAmount: 0,
    isDirty: true, hasError: false, errorMessage: '', showProductSelector: null, saving: false,
    savedSlipId: null, savedSlipNo: null, savedSlipVersion: null,
    serverDraftId: null, serverDraftVersion: null,
    autoSaveStatus: 'idle', lastSavedAt: null, showPrint: false, createdAt: 0,
    slipStatus: 'INPUTTING',
    pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
    fieldWork: { workId: 'w1', shiftId: 's1', returnedAt: 1000 },
    ...o,
  });

  it('PC で手を入れていない（外場の値だけ・未保存）なら聞かない', () => {
    expect(slipTabState.needsTabCloseConfirmation(base())).toBe(true);
    expect(slipTabState.needsReturnedFieldCloseConfirmation(base())).toBe(false);
  });

  it('PC で手を入れた未保存の札は聞く', () => {
    expect(slipTabState.needsReturnedFieldCloseConfirmation(base({ fieldWork: { workId: 'w1', shiftId: 's1', returnedAt: 1000, pcEditedAt: 5 } }))).toBe(true);
  });

  it('手を入れていても保存済みで変更なしなら聞かない（普段の閉じ方と同じ）', () => {
    expect(slipTabState.needsReturnedFieldCloseConfirmation(base({ isDirty: false, savedSlipId: 9, fieldWork: { workId: 'w1', shiftId: 's1', returnedAt: 1000, pcEditedAt: 5 } }))).toBe(false);
  });
});
