import type { TranslateParams, TranslationKey } from '../i18n';
import { isManualAmountItem } from './slipItemManual';
import type { SlipTabState, SlipFormItem, SlipItem } from '../types';
import { priceTaxMode } from './salePriceTax';
import { emptySlipFormItem } from '../types';
import { paymentConfirmedLabel } from './slipStatusLabels';
import { plateDetailText } from './tabIdentity';
import { isFieldRowWithoutName } from './fieldOrderTabs';

/** 保存に足りない項目 */
export type MissingSaveField = '車号' | '顧客名' | '品目' | '品名';

/** A delayed customer registration must not bind its ID to a different customer now being edited. */
export function isCurrentCustomerSelection(current: SlipTabState | undefined, submitted: SlipTabState): boolean {
  return !!current && current.customerId === submitted.customerId
    && current.customerName === submitted.customerName && current.plateNo === submitted.plateNo;
}

/**
 * 後端へ送る明細行かどうかの単一判定。
 *
 * 送信側（SlipForm / NewSlip の保存）と、保存応答の書き戻し側（applySavedItems）が
 * 同じ行集合・同じ順序を見ていないと、応答の n 番目を別の行に書き込む。
 * 判定を1箇所に閉じ込めて、片方だけ条件が変わる事故を構造的に起こせなくする。
 */
export function isSubmittableItem(
  it: Pick<SlipFormItem, 'productName' | 'grossWeight' | 'emptyWeight' | 'dustRate'
    | 'weightDeduction' | 'unitPrice' | 'amount'>
): boolean {
  // 通常行は「品名・重量・金額がある」（大王 2026-09-27「有品名、有重量、有金额」）。
  // 単価の無い行（金額 0）は伝票に入れない —— 黙って落とさず、画面で灰色にして数を言う（isUnpricedItem）。
  // 加えて、重量を持たない「金額のみの調整行」（運賃・ダスト費の控除）も送信対象にする。どちらも品名は必須。
  if (!it.productName) return false;
  if (isManualAmountItem(it as SlipFormItem)) return true;
  return !!it.grossWeight && !isUnpricedItem(it);
}

function numOf(v: string | undefined | null): number {
  if (v === undefined || v === null || v === '') return 0;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 品名と総重量はあるのに単価が無く金額 0 の行 —— 伝票に入らない行。
 * 画面ではこの行を灰色にし、合計の横と保存時に「単価未入力の行 N 件は伝票に入りません」と言う。
 * 調整行（金額だけの行）はここに当たらない（単価 0 でも金額が 0 でない）。
 */
export function isUnpricedItem(
  it: Pick<SlipFormItem, 'productName' | 'grossWeight' | 'unitPrice' | 'amount'>
): boolean {
  return !!it.productName && numOf(it.grossWeight) !== 0
    && numOf(it.unitPrice) === 0 && numOf(it.amount) === 0;
}

/** 伝票に入らない単価未入力の行の数（合計の横の注記・保存時の知らせで共用） */
export function countUnpricedItems(
  items: ReadonlyArray<Pick<SlipFormItem, 'productName' | 'grossWeight' | 'unitPrice' | 'amount'>>
): number {
  return items.filter(isUnpricedItem).length;
}

/**
 * 伝票タブが保存可能かの単一判定。
 * TabBar のバッジ・フォームのバッジ・保存ボタン・Ctrl+S ガード・
 * 閉じる確認ダイアログ・「保存して閉じる」の6箇所で共用する。
 * （かつて TabBar だけ operatorName を見て plateNo を見ておらず、
 *   「保存可」バッジが点いているのに保存ボタンが灰色、という不一致が起きていた）
 */
export function canSaveTab(
  tab: Pick<SlipTabState, 'plateNo' | 'customerName' | 'items'>
): { ok: boolean; missing: MissingSaveField[] } {
  const missing: MissingSaveField[] = [];
  if (!tab.plateNo) missing.push('車号');
  if (!tab.customerName) missing.push('顧客名');
  if (!tab.items.some(isSubmittableItem)) missing.push('品目');
  // 外場が重量だけ送った行が残っていれば、他の行が揃っていても伝票にしない（裁定 141・品名を選べば通る）
  if (tab.items.some(isFieldRowWithoutName)) missing.push('品名');
  return { ok: missing.length === 0, missing };
}

/** 閉じる確認・警告でタブを指し示す名前（ダイアログの一覧とトーストで共用する） */
export function getTabLabel(tab: Pick<SlipTabState, 'plateNo' | 'customerName'>): string {
  if (tab.customerName && tab.plateNo) return `${tab.plateNo} ${tab.customerName}`;
  if (tab.customerName) return tab.customerName;
  if (tab.plateNo) return `車号 ${tab.plateNo}`;
  return '新規伝票';
}

/**
 * 表示用のタブ名。<b>getTabLabel は残す</b> — あちらは slipEditLog が localStorage の
 * 記録スナップショットに書く（＝データ。言語で揺れてはいけない）。
 * ダイアログ・トーストなど<b>画面に出す</b>ときだけこちらを使い、画面の言語で組む。
 */
export function getTabLabelT(
  tab: Pick<SlipTabState, 'plateNo' | 'customerName'> & Partial<Pick<SlipTabState, 'pendingPlateRegion' | 'pendingPlateClass' | 'pendingPlateKana'>>,
  t: (key: TranslationKey, params?: TranslateParams) => string
): string {
  if (tab.customerName && tab.plateNo) return `${tab.plateNo} ${tab.customerName}`;
  if (tab.customerName) return tab.customerName;
  // 名前が無い同じ車号の 2 枚を、ダイアログ・トーストでも見分けられるように（大王 2026-10-24）
  if (tab.plateNo) return [t('slip.tab.plateOnly', { plate: tab.plateNo }), plateDetailText(tab)].filter(Boolean).join(' ');
  return t('slip.tab.newSlip');
}

/** 「保存して閉じる」で確定できないタブと、その理由 */
export interface UnsavableTab {
  tab: SlipTabState;
  missing: MissingSaveField[];
}

/**
 * 「保存して閉じる」の事前検査 — 閉じる対象を「確定できる」「できない」に分ける。
 *
 * かつて NewSlip の保存ループが、条件を満たさないタブを黙って continue し、
 * skip した事実をどこにも残さないまま全タブを閉じて「保存して閉じました」を出していた。
 * 現場の入力順は「車が来る → 計量 → 値決め → 最後に相手先」なので、
 * 店じまいの一括クローズでは「計量も単価も入っているが顧客名だけ空」の 1 枚が
 * 必ず混ざる。それが黙って捨てられていた（伝票番号を食わないので帳は狂わないが、
 * 計量済みの 1 台ぶんの入力が消える）。
 *
 * 判定は canSaveTab に一本化する。ここは新しい条件を持たない
 * （ループ側は車号を見ず operatorName を見ており、ダイアログの表示ともずれていた）。
 */
export function planSaveAndClose(tabs: SlipTabState[]): {
  savable: SlipTabState[];
  unsavable: UnsavableTab[];
} {
  const savable: SlipTabState[] = [];
  const unsavable: UnsavableTab[] = [];
  for (const tab of tabs) {
    const { ok, missing } = canSaveTab(tab);
    if (ok) savable.push(tab);
    else unsavable.push({ tab, missing });
  }
  return { savable, unsavable };
}

/** 保存できなかったタブを「どれが・何故」の形に並べる（中止を伝える文面） */
export function describeUnsavableTabs(
  unsavable: UnsavableTab[],
  t: (key: TranslationKey, params?: TranslateParams) => string
): string {
  const missingLabel = (m: MissingSaveField) =>
    m === '車号' ? t('slip.missing.plateNo') : m === '顧客名' ? t('slip.missing.customerName') : t('slip.missing.items');
  return unsavable
    .map(u => t('slip.tab.unsavableRow', { label: getTabLabelT(u.tab, t), missing: u.missing.map(missingLabel).join('・') }))
    .join(' / ');
}
/** 入力欄の数値化。空欄・'-'・'1.' などの途中の値は 0 として読む（updateTabItem と同じ規則） */
function toNum(s: string): number {
  return parseFloat(s) || 0;
}

/**
 * 保存応答の確定値を明細行へ書き戻す。
 *
 * これが無いと、画面の金額と保存された金額がずれたまま現金が払われる。
 * その伝票は「実際にお金が出た伝票」として当日の締めに入るので、締めが現金と合わない。
 * ダスト率の空欄問題(M2)はその一例に過ぎず、書き戻しが無い限り同種のズレは再発する。
 *
 * 対応付け: 送信対象だった行(isSubmittableItem)を上から順に応答明細と突き合わせる。
 *
 * 入力中の値を壊さない仕掛け: 応答は計算結果だけでなく
 * 入力値(品目名/総重量/皮重/ダスト率/重量引/単価)も返している。
 * これが今の行と一致する行だけ書き戻す。一致しない行は送信後に打ち直された行なので触らない。
 * 1行でも書き戻せなければ complete=false を返す。呼び出し側はそれを見て
 * 合計を後端値ではなく画面の行から取り直し、未保存扱い(isDirty)を続ける。
 */
export function applySavedItems(
  items: SlipFormItem[],
  savedItems: SlipItem[],
  submittedItems?: SlipFormItem[],
  /** 続き伝票（BOARD #34）: この 1 枚に載せた行だけを対応付ける（表の行番号）。省略 = 全行＝1 枚 */
  onlyRows?: ReadonlySet<number>,
): { items: SlipFormItem[]; complete: boolean } {
  const next = [...items];
  let complete = true;
  let cursor = 0;
  const submittedRows = submittedItems?.filter(isSubmittableItem);

  for (let i = 0; i < next.length; i++) {
    const it = next[i];
    if (!isSubmittableItem(it)) {   // 送っていない行
      // 保存で後端から消えた明細の id を持ち続けると、単価を入れ直した次の保存が「明細IDが無い」の 400 で止まる
      if (!onlyRows && it.itemId != null && !savedItems.some(item => item.id === it.itemId)) {
        next[i] = { ...it, itemId: undefined, unit: undefined, clientItemKey: undefined };
      }
      continue;
    }
    if (onlyRows && !onlyRows.has(i)) continue;   // 別の 1 枚（続き伝票）に載る行
    const submittedIndex = submittedRows
      ? submittedRows.findIndex(sent => !!it.clientItemKey && sent.clientItemKey === it.clientItemKey)
      : cursor;
    const saved = savedItems[submittedIndex];
    if (submittedRows && submittedIndex !== cursor) complete = false;
    cursor += 1;
    if (!saved) { complete = false; continue; }
    const sent = submittedRows?.[submittedIndex];
    if (sent && (sent.productName !== it.productName || sent.productId !== it.productId)) {
      complete = false;
      continue;
    }
    // 応答が持つ入力値と今の行が完全一致する行だけ書き戻す。
    // 数値が欠けた応答(旧デプロイ・部分応答)も一致しないので自動的に見送られる。
    const usable =
      Number.isFinite(saved.netWeight)
      && Number.isFinite(saved.amount)
      && it.productName === saved.productName
      && toNum(it.grossWeight) === saved.grossWeight
      && toNum(it.emptyWeight) === saved.emptyWeight
      && toNum(it.dustRate) === saved.dustRate
      && toNum(it.weightDeduction) === saved.weightDeduction
      && toNum(it.unitPrice) === saved.unitPrice
      && priceTaxMode(it.priceTaxMode) === priceTaxMode(saved.priceTaxMode)
      // 調整行は amount が唯一の送信値。ここを突き合わせないと、送信中に打ち替えた額が
      // 後端の旧額で黙って上書きされ、しかも「保存済み(isDirty=false)」になる。
      // 通常行は単価差で守られている経路が、調整行にだけ空いていた穴。
      && (!isManualAmountItem(it) || toNum(it.amount) === saved.amount);

    // A submitted local key proves identity even when the weight was edited in flight.
    // Legacy callers without that snapshot need matching values before attaching metadata.
    if ((sent || usable) && saved.productName === it.productName && Number.isSafeInteger(saved.id) && saved.id > 0) {
      next[i] = { ...it, itemId: saved.id,
        // A partial response cannot erase a known snapshot for the same server row.
        unit: saved.unit === undefined && it.itemId === saved.id ? it.unit ?? null : saved.unit ?? null,
        taxMaterialClassification: saved.taxMaterialClassification ?? it.taxMaterialClassification,
        taxMaterialClassificationSource: saved.taxMaterialClassificationSource ?? it.taxMaterialClassificationSource,
        taxMaterialOriginalClassification: saved.taxMaterialOriginalClassification ?? null,
        taxMaterialOverrideReason: saved.taxMaterialOverrideReason ?? null,
        taxMaterialOverriddenBy: saved.taxMaterialOverriddenBy ?? null,
        taxMaterialOverriddenAt: saved.taxMaterialOverriddenAt ?? null,
      };
    }
    if (!usable) { complete = false; continue; }

    const dust = Number(saved.dustDeduction) || 0;
    next[i] = {
      ...next[i],
      // 空欄の見せ方は updateTabItem と揃える（0 の欄は空、単価0の行は金額を出さない）
      dustDeduction: dust > 0 ? String(dust) : '',
      netWeight: String(saved.netWeight),
      // 単価 0 の通常行は金額を出さない。ただし調整行は単価 0 のまま金額が本体なので、
      // 「単価が 0 だから空」の規則を当てると保存した瞬間に画面から金額が消える。
      amount: (saved.unitPrice !== 0 || isManualAmountItem(it))
        ? String(saved.amount) : '',
    };
  }

  // 応答の明細数と送信対象行の数が合わない = 対応付けが崩れている。合計を後端値で塗らない。
  if (cursor !== savedItems.length) complete = false;
  if (submittedRows && submittedRows.length !== savedItems.length) complete = false;

  return { items: next, complete };
}

/**
 * 「クリア」(SlipForm) と「タブリセット」(NewSlip) が消す欄の一覧。
 *
 * かつて二箇所に手書きされていたため、SlipTabState に欄が増えるたび
 * 片方だけ消し忘れが起きていた。実害が出たのが下書きの紐付けで、
 * serverDraftId が残ったまま次の車を打つと、その下書き保存が
 * 前の車の下書きを丸ごと上書きし、確定すると前の車の下書きが削除されていた。
 * 消す側を一箇所に閉じ込めて、欄の追加漏れを構造的に起こせなくする。
 *
 * operatorName は意図的に含めない — 同じ人が続けて打つので引き継ぐ。
 */
export function buildTabResetPatch(): Partial<SlipTabState> {
  return {
    // 前の客の受付（受け取ったが結び付いていない）をタブから放す合図（SlipForm・0 の決定 2026-09-27）
    counterResetAt: Date.now(),
    // 元へ戻すの「署名を捨てる」合図を次の客へ持ち越さない（A 審 F3）。分けた印も消す（F2・世代が消えて前の客の枚も外れる＝F1）
    counterResetForce: undefined,
    split: undefined,
    splitOrigin: undefined,
    splitGen: undefined,
    // 接力の印（前の客の署名済みを次の客へ持ち越さない）
    splitSignedSession: undefined,
    splitHandedSession: undefined,
    splitHandoffAt: undefined,
    splitSame: undefined,
    counterPrintPages: undefined,
    counterGroupSave: undefined,
    plateNo: '',
    customerName: '',
    customerNameKana: undefined,
    customerId: undefined,
    // 前の客で PC が選んだ印を次の客へ持ち越さない（持ち越すと、iPad が同じ顧客を自動で付けたとき「PC の明示選択」と誤読する）
    operatorPickedCustomerId: undefined,
    transactionAddress: undefined,
    transactionProfileChoice: undefined,
    region: '',
    remarks: '',
    paymentMethod: 'CASH',
    paymentMethodPicked: undefined,
    accountSwapMemo: undefined,
    paymentDefaultAsk: undefined,
    slipType: 'PURCHASE',
    saleRecordState: undefined,
    pendingConfirm: undefined,
    confirmReopenAt: undefined,
    // 税率(V25) — 前の車の 8% を次の車に持ち越さない。undefined = 「画面は指定していない」
    // で、後端が 顧客既定→会社既定 を当てる状態。残すと SlipForm.tsx が明示送信するので
    // 相手が変わっても古い率が既定を上書きし続ける（保存応答でも 10 が焼き付くため、
    // 一度保存したタブは消さない限り二度と undefined に戻れない）
    taxRate: undefined,
    items: Array.from({ length: 7 }, () => emptySlipFormItem()),
    totalAmount: 0,
    taxAmount: 0,
    isDirty: false,
    hasError: false,
    errorMessage: '',
    showProductSelector: null,
    saving: false,
    // 伝票の紐付け（楽観ロックの版数まで落とさないと、次の保存が他人の更新を踏む）
    savedSlipId: null,
    savedItemIds: undefined,
    savedSlipNo: null,
    savedSlipVersion: null,
    slipStatus: 'INPUTTING',
    // 下書きの紐付け — 残すと次の車の入力が前の車の下書きを上書き／削除する
    serverDraftId: null,
    serverDraftVersion: null,
    // 「⏸ 第2回待ち」（V179）の紐付け —— 次の車を前の車の待ちの回数・持ち主で始めない（待ちそのものはサーバーに残る）
    weighRound: undefined,
    visitAt: undefined,
    visitsDone: undefined,
    pendingWait: undefined,
    holderToken: undefined,
    draftMoved: undefined,
    // 保存の冪等キー（M3）— クリア＝この保存試行の放棄。残すと次の全く別の伝票の
    // create が旧キーで後端に引き当てられ、旧伝票が返って新しい取引が保存されない
    clientRequestKey: null,
    autoSaveStatus: 'idle',
    lastSavedAt: null,
    // 前の車の車牌詳細・実行済みカウントを次の車に持ち越さない
    pendingPlateRegion: '',
    pendingPlateClass: '',
    pendingPlateKana: '',
    actionsDone: undefined,
    // 顧客の売り先快照 — customerId と運命共同（customerId が消えるときは必ずここも消す）
    customerIsSalesPartner: undefined,
    customerHasSales: undefined,
  };
}

/**
 * 消したら惜しい入力が入っているか — クリア／リセットで確認を挟むかの判定。
 *
 * isDirty では判定できない。下書き保存が成功すると isDirty は false に戻るが、
 * 画面にある入力の価値は変わらないため、かつて NewSlip 側だけ無警告で消えていた。
 */
export function hasTabContent(
  tab: Pick<SlipTabState, 'plateNo' | 'customerName' | 'remarks' | 'items'>
): boolean {
  if (tab.plateNo || tab.customerName || tab.remarks) return true;
  return tab.items.some(it =>
    !!(it.productName || it.grossWeight || it.emptyWeight ||
       it.dustRate || it.weightDeduction || it.unitPrice || it.amount));
}

/** A clean server draft is already recoverable; closing its tab is not discarding input. */
export function needsTabCloseConfirmation(tab: SlipTabState): boolean {
  // PRINTED / LEDGER_CONFIRMED / VOID are server-final, read-only faces.  A
  // background enrichment (for example the customer kana lookup) can still
  // leave the local dirty bit set after opening one.  Treating that incidental
  // bit as an editable change offered "save and close" for a slip which the
  // form itself correctly locks.  Closing a locked face must never start an
  // update request; returning to SAVED is the explicit edit path.
  if (tab.slipStatus === 'PRINTED' || tab.slipStatus === 'LEDGER_CONFIRMED'
      || tab.slipStatus === 'VOID') return false;
  if (!tab.isDirty && (tab.savedSlipId != null || tab.serverDraftId != null
    || tab.slipStatus === 'SAVED')) return false;
  return hasTabContent(tab);
}

/**
 * 外場へ戻したまま閉じる（「戻したまま閉じる」を選んだ後）に、未保存の確認をもう一度出すか。
 * 外場の値は外場の記録に残るので、PC で手を入れていなければ出さない。手を入れていれば普段どおり聞く
 * （大王問答卡「PC 没手改就只问一次」・裁定 128 の注記）。
 */
export function needsReturnedFieldCloseConfirmation(tab: SlipTabState): boolean {
  return tab.fieldWork?.pcEditedAt != null && needsTabCloseConfirmation(tab);
}

/** Ignore stale/duplicate ids, and never strand a live tab outside the visible order. */
export function normalizeTabOrder(tabs: readonly Pick<SlipTabState, 'id'>[], order?: readonly string[]): string[] {
  const live = new Set(tabs.map(tab => tab.id));
  return [...new Set([...(order ?? []), ...tabs.map(tab => tab.id)])].filter(id => live.has(id));
}

/** 下書きの復元結果。restoreFromDraft がそのまま set できる形 */
export interface DraftMergeResult {
  tabs: SlipTabState[];
  tabOrder: string[];
  activeTabId: string;
}

/**
 * 下書きの復元を「差し替え」ではなく「併合」にする。
 *
 * <p>取引履歴の 編集／コピー と顧客詳細のコピーは、<b>タブを足してから</b> /new-slip へ移る。
 * その日はじめての訪問だと復元がまだ走っていない（initialized=false）ので、移った先で
 * 復元が動く。ここで tabs を丸ごと差し替えると<b>足したばかりのタブが無音で消える</b>
 * — エラーもトーストも出ないので、利用者はコピーできたと思っている（2026-08-16 の事故）。
 * 逆に「足したタブを守るために下書きを捨てる」のは、より大きな無音の損失になる。</p>
 *
 * <p>規則:</p>
 * <ul>
 *   <li>中身のないタブは持ち越さない — 起動時の空タブが復元のたびに1枚増えるのを防ぐ</li>
 *   <li>同じ id は<b>手元側</b>を残す。下書きは1秒デバウンスで書かれ、画面を離れると
 *       保留中の保存が取り消されるので、同じタブなら手元の方が必ず新しい</li>
 *   <li>同じ伝票（savedSlipId）が両側に在れば1枚にまとめ、<b>下書き側</b>を残して選ぶ。
 *       下書き側には未保存の書き込みが入っているので、捨てると別の無音の損失になる
 *       — 大王裁定 2026-08-16。`addTabFromSlip` の「既に開いていれば切り替える」と同じ口径</li>
 * </ul>
 */
export function mergeDraftIntoTabs(input: {
  draftTabs: SlipTabState[];
  draftActiveTabId: string;
  currentTabs: SlipTabState[];
  currentActiveTabId: string;
  draftTabOrder?: string[];
  currentTabOrder?: string[];
}): DraftMergeResult {
  const { draftTabs, draftActiveTabId, currentTabs, currentActiveTabId } = input;

  const carried = currentTabs.filter(hasTabContent);
  const carriedIds = new Set(carried.map(t => t.id));
  const kept = draftTabs.filter(t => !carriedIds.has(t.id));

  // 同じ伝票を2枚開かせない。まとめ先を覚えておき、選択をそちらへ引き継ぐ
  const draftTabBySlipId = new Map<number, string>();
  for (const t of kept) {
    if (t.savedSlipId != null) draftTabBySlipId.set(t.savedSlipId, t.id);
  }
  const absorbedInto = new Map<string, string>();
  const appended = carried.filter(t => {
    const into = t.savedSlipId != null ? draftTabBySlipId.get(t.savedSlipId) : undefined;
    if (into === undefined) return true;
    absorbedInto.set(t.id, into);
    return false;
  });

  const tabs = [...kept, ...appended];
  if (tabs.length === 0) {
    return { tabs: currentTabs, tabOrder: normalizeTabOrder(currentTabs, input.currentTabOrder), activeTabId: currentActiveTabId };
  }

  // 利用者が直前に触ったタブを選ぶ。まとめられたならまとめ先を選ぶ。
  // どちらも無ければ下書きの選択へ、それも消えていれば先頭へ
  //（消えたタブを指したままだとフォーム領域が空白になる）
  const wanted = absorbedInto.get(currentActiveTabId) ?? currentActiveTabId;
  const activeTabId = tabs.some(t => t.id === wanted) ? wanted
    : tabs.some(t => t.id === draftActiveTabId) ? draftActiveTabId
    : tabs[0].id;

  const tabOrder = normalizeTabOrder(tabs, [
    ...(input.draftTabOrder ?? draftTabs.map(tab => tab.id)),
    ...(input.currentTabOrder ?? currentTabs.map(tab => tab.id)),
  ]);
  return { tabs, tabOrder, activeTabId };
}

/** タブバーの見た目状態。配色とラベルは TabBar 側（見た目の都合）に置く */
export type TabVisualState =
  'empty' | 'partial' | 'drafted' | 'ready' | 'saved' | 'modified'
  | 'printed' | 'confirmed' | 'saleUnconfirmed' | 'saleConfirmed' | 'void';

/**
 * もう編集できない状態か（＝「紙」になった伝票）。
 *
 * <p>この 3 つは触れないという一点で同じなので、画面表現も同じ「紙」に揃える。
 * 顔（スタンプの文言と色、取れる次の行動）だけが違う — 大王の裁定 2026-08-08。</p>
 *
 * <p><b>VOID がここに居ることが重要</b>: 以前は {@code getVisualState} にも
 * SlipForm の {@code isLocked} にも VOID の分岐が無く、作廃伝票を開くと
 * <b>編集も保存もできてしまった</b>（通常の導線は取引履歴側で塞がれているが、
 * 防護はゼロだった）。判定をここに集約して両方から使う。</p>
 */
export const LOCKED_VISUAL_STATES: readonly TabVisualState[] = [
  'printed', 'confirmed', 'saleUnconfirmed', 'saleConfirmed', 'void',
];

export function isLockedVisualState(s: TabVisualState): boolean {
  return LOCKED_VISUAL_STATES.includes(s);
}

/**
 * タブの状態判定。TabBar の表示と、保存可否の説明を同じ根拠から出すため純関数で持つ。
 */
export function getVisualState(tab: SlipTabState): TabVisualState {
  // 作廃が最優先 — 取消された伝票は、印刷済でも記帳済でも「作廃」として扱う
  if (tab.slipStatus === 'VOID') return 'void';
  if (tab.slipStatus === 'LEDGER_CONFIRMED') return 'confirmed';
  if (tab.slipStatus === 'PRINTED' && tab.slipType === 'SALE') {
    if (tab.saleRecordState === 'confirmed') return 'saleConfirmed';
    if (tab.saleRecordState === 'unconfirmed') return 'saleUnconfirmed';
    // 更新前のローカルタブは計上状態を持たない。不明を「未計上」と断言せず、
    // 従来どおり中性の印刷済として見せ、NewSlip の補完取得を待つ。
    return 'printed';
  }
  // 印刷済は isDirty を見ない。'modified'（保存済みだが未保存の変更がある）は SAVED だけの状態。
  //
  // ⚠️ ここに PRINTED を含めていたため、a819d0c で isLocked を slipStatus 直読みから
  //    visualState 由来へ変えた瞬間に **印刷済の伝票だけロックが外れる** 退行になった
  //    （2026-08-08、売掛金窓の査読で発覚。打印窓と当方が独立に同じ修正へ辿り着いた）。
  //    `modified` は LOCKED_VISUAL_STATES に無いので isLocked=false になり、
  //    紙の顔もスタンプも出ず、編集も開き、**再印刷ボタンが画面から消える**
  //    （非ロック枝の再印刷は同じコミットが「到達不能」として撤去済みで、両枝から消える）。
  //
  //    しかも isDirty は人が編集しなくても勝手に立つ（実測2経路）:
  //      ① 登録顧客の伝票を履歴から開く → 顧客名カナの自動取得 useEffect
  //      ② ロック側ツールバーの Mail/LINE/Slack 送信記録（actionsDone）
  //    どちらも updateTabField(s) 経由でストアが無条件に isDirty:true を立てる。
  //    ②では「紙の顔で開く → Mail を送る → 目の前で編集画面に化ける」まで起きていた。
  //
  //    そもそも後端（SlipService の更新ガード）が PRINTED の更新を拒否するので、
  //    「印刷済なのに未保存の変更がある」は保存しようのない、意味を持たない状態。
  if (tab.slipStatus === 'SAVED' && tab.isDirty) return 'modified';
  if (tab.slipStatus === 'PRINTED') return 'printed';
  if (tab.slipStatus === 'SAVED') return 'saved';

  // 下書きはサーバーに在るので、このタブを閉じても失われない。
  // 「入力中」と同じ見た目だと、消えて困る入力と困らない入力が見分けられない。
  // 未反映の変更がある間(isDirty)は 保存可／入力中 のまま催促を続ける。
  if (tab.serverDraftId !== null && !tab.isDirty) return 'drafted';

  // 保存条件はフォーム側と単一の判定を共用する（かつて車号を見ず入力者を見ていた）
  if (canSaveTab(tab).ok && tab.isDirty) return 'ready';

  if (hasTabContent(tab)) return 'partial';

  return 'empty';
}

export interface LockedStateFace {
  stampLabel: string;
  statusLabel: string;
  tabLabel: string;
  longStamp: boolean;
}

/** タブ・上部状態・中央印章が同じロック状態を別の言葉で話さないための正本。 */
export function getLockedStateFace(state: TabVisualState): LockedStateFace | null {
  switch (state) {
    case 'printed':
      return { stampLabel: '印刷済', statusLabel: '印刷済', tabLabel: '✓ 印刷済', longStamp: false };
    case 'confirmed': {
      const label = paymentConfirmedLabel();
      return { stampLabel: label, statusLabel: `✓ ${label}`, tabLabel: `✓ ${label}`, longStamp: false };
    }
    case 'saleUnconfirmed':
      return {
        stampLabel: '印刷済・未計上', statusLabel: '印刷済・未計上',
        tabLabel: '印刷済・未計上', longStamp: true,
      };
    case 'saleConfirmed':
      return { stampLabel: '計上済', statusLabel: '✓ 計上済', tabLabel: '✓ 計上済', longStamp: false };
    case 'void':
      return { stampLabel: '作　廃', statusLabel: '✕ 作廃', tabLabel: '✕ 作廃', longStamp: false };
    default:
      return null;
  }
}

export interface LockedToolbarActions {
  /** payLater = 後日払いの伝票（出納帳へは「支払う」で入る） */
  primary: 'payment' | 'saleRecord' | 'payLater' | null;
  editReturn: boolean;
  voidTransaction: boolean;
}

/** ロック状態と取引区分から、上部に出してよい業務操作だけを返す。 */
export function getLockedToolbarActions(tab: SlipTabState): LockedToolbarActions {
  const state = getVisualState(tab);
  if (state === 'void') {
    return { primary: null, editReturn: false, voidTransaction: false };
  }
  if (state === 'confirmed') {
    // 記入済みでも 1 手で編集に戻せる（大王 2026-12-20 問答卡・08-09「作廃だけ」を覆す）。出納帳から外すのは後端
    return { primary: null, editReturn: true, voidTransaction: true };
  }
  if (tab.slipStatus === 'PRINTED') {
    return {
      primary: state === 'saleUnconfirmed'
        ? 'saleRecord'
        : tab.slipType === 'SALE' ? null
          : tab.paymentMethod === 'PAY_LATER' ? 'payLater' : 'payment',
      editReturn: true,
      voidTransaction: false,
    };
  }
  return { primary: null, editReturn: false, voidTransaction: false };
}

/** 更新前のローカルタブだけを、計上状態の読取補完対象にする。 */
export function needsSaleRecordHydration(tab: SlipTabState): boolean {
  return tab.slipType === 'SALE'
    && tab.slipStatus === 'PRINTED'
    && tab.savedSlipId != null
    && tab.saleRecordState == null;
}

/** confirm-sale は業務失敗も 200 を返すため、状態を進めてよい結果を明示する。 */
export function confirmsSaleRecordState(status: string | undefined): boolean {
  return status === 'CREATED' || status === 'ALREADY_CONFIRMED';
}

/** 「編集に戻す」で維持される業務状態を取引区分ごとに明記する。 */
export function getEditReturnMessage(tab: SlipTabState): string {
  const lead = '伝票のロックを解除して再編集できるようにします。修正後は再度印刷してください。';
  if (tab.slipStatus === 'LEDGER_CONFIRMED') {
    return '伝票のロックを解除して再編集できるようにします。出納帳の記録も取り消します（在庫・未払の買掛金も戻ります）。直したら刷り直して、もう一度出納帳へ記入してください。';
  }
  if (tab.slipType !== 'SALE') {
    return `${lead}必要に応じて出納帳へ記入してください。`;
  }
  if (tab.saleRecordState === 'confirmed') {
    return `${lead}売鉄記録の計上済みの状態はそのまま維持されます。`;
  }
  if (tab.saleRecordState === 'unconfirmed') {
    return `${lead}売鉄記録の未計上の状態はそのまま維持されます。`;
  }
  return `${lead}売鉄記録への計上状態はそのまま維持されます。`;
}

/**
 * このタブは販売（売鉄）伝票か（F8-B1）。
 *
 * <p>タブの色は「保存状態」を表しており（modified が橙）、取引の向きは別軸。
 * 向きは車号バッジの色と「販売」ピルで示す。判定をここに集約しておけば、
 * 表示側は slipType の既定値（未設定＝仕入）を気にしなくてよい。</p>
 */
export function isSaleTab(tab: Pick<SlipTabState, 'slipType'>): boolean {
  return (tab.slipType ?? 'PURCHASE') === 'SALE';
}

/**
 * 上限判定 —— 保存の門（performSave）・保存釦の顔・強制印刷の出し分け（{@link forcePrintDeadEnd}）で共用する。
 */
export function getSlipOverflow(tab: Pick<SlipTabState, 'items' | 'totalAmount'>) {
  const totalNetWeight = tab.items.reduce((sum, it) => sum + (parseFloat(it.netWeight) || 0), 0);
  return {
    totalNetWeight,
    weightOverflow: totalNetWeight > 99000,
    // 逆有償で合計が負になり得るため絶対値で判定する
    amountOverflow: Math.abs(tab.totalAmount) > 999999999,
  };
}
