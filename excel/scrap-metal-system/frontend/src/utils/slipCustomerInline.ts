/**
 * 開単の客区（大王 2026-10-27 問答卡「照草稿做」・D 草稿 FQuHo5zih33sREg6eHfPhN）の判断。JSX に書かない。
 *
 * - ②「✎ 修正」: 顧客を選んだ単の顧客名の右端に出す釦と、その下に浮く面板の判断
 * - ③ 会社名義の車: 車号＋車牌詳細が 1 社の法人の車と全部一致したときの黄条／小札
 *
 * 事故の発端（10-27 車号 2618）: 証件の読み違い「|姓名 平成…日生」がそのまま氏名になり伝票に刷られた。
 */

/** 証件の読み取りが氏名として壊れている（区切り記号・数字・日付・「姓名」の見出しを含む）。面板の原文欄を赤くするだけ */
export function isBrokenOcrName(s: string | null | undefined): boolean {
  if (!s) return false;
  const v = s.trim();
  if (!v) return false;
  return /[|｜]/.test(v) || /[0-9０-９]/.test(v) || /(平成|昭和|令和|大正)/.test(v) || /[年月]\s*\S*日/.test(v) || /姓\s*名/.test(v);
}

export type CorrectionButtonState = 'hidden' | 'enabled' | 'printed';

/**
 * 「✎ 修正」の状態。新しいお客様（顧客 id 無し）には出さない。
 * 印刷済み・記帳済み・作廃は灰色（直すなら顧客管理から）—— 刷った紙と主档を別の名前にしない（後端も 409）。
 */
export function correctionButtonState(input: {
  customerId: number | null | undefined;
  slipStatus: string | null | undefined;
  hasName: boolean;
}): CorrectionButtonState {
  if (input.customerId == null || !input.hasName) return 'hidden';
  if (input.slipStatus === 'PRINTED' || input.slipStatus === 'LEDGER_CONFIRMED' || input.slipStatus === 'VOID') return 'printed';
  return 'enabled';
}

export type CorrectionField = 'name' | 'address' | 'phone';

export interface CorrectionRow {
  field: CorrectionField;
  checked: boolean;
  /** 開いた時点の主档の値 */
  current: string;
  /** 打ち直した値 */
  value: string;
}

/** 実際に変わる欄（勾選して・前後で値が違う）。空白は前後を落として比べる */
export function changedCorrectionFields(rows: CorrectionRow[]): CorrectionField[] {
  return rows.filter(r => r.checked && r.value.trim() !== r.current.trim()).map(r => r.field);
}

/** 面板を開いたときの既定。勾選は全部外し、打つ欄は今の値（勾選した欄だけ主档へ・裁定 4） */
export function initialCorrectionRows(p: { name?: string | null; address?: string | null; phone?: string | null }): CorrectionRow[] {
  return (['name', 'address', 'phone'] as const).map(field => {
    const current = (p[field] ?? '').trim();
    return { field, checked: false, current, value: current };
  });
}

/**
 * 「✎ 修正」を保存した後、本単（タブ）へ写す欄。<b>勾選して変えた欄だけ</b>（PR #1177 査読 P2: 勾選していない氏名で
 * 本単の手直しを主档の旧名へ戻さない）。住所は主档の控え（customerAddress）と本次の取引住所（transactionAddress）の両方 ——
 * 保存はこの取引住所で「订单姓名与地址」を選び直すので、証件・登録の住所へ戻らない（P1）。電話は本単に持たない
 */
export function slipFixTabPatch(
  changed: ReadonlyArray<string>,
  updated: { name: string; address?: string | null },
): { customerName?: string; customerAddress?: string | null; transactionAddress?: string } {
  return {
    ...(changed.includes('name') ? { customerName: updated.name } : {}),
    ...(changed.includes('address') ? { customerAddress: updated.address ?? null, transactionAddress: updated.address ?? '' } : {}),
  };
}

/** 本次の訂正の印（受付・顧客・車号・reset）がこの受付と今のタブにまだ合っているか。外れた印は効かない */
export function correctionMarkHolds(
  mark: { sessionId: string; customerId: number; plateNo: string; resetAt: number } | null | undefined,
  sessionId: string,
  tab: { customerId?: number | null; plateNo: string; counterResetAt?: number | null },
): boolean {
  return !!mark && mark.sessionId === sessionId && mark.customerId === tab.customerId
    && mark.plateNo === tab.plateNo && mark.resetAt === (tab.counterResetAt ?? 0);
}

/** 修正した後に客名の隣の小札へ出す説明（「10:42 山田 → 山田 太郎（証件の原文は履歴に残しています）」の材料） */
export function correctedChipTime(at: string | null | undefined): string {
  if (!at) return '';
  const m = /T(\d{2}):(\d{2})/.exec(at);
  return m ? `${m[1]}:${m[2]}` : '';
}

/** 品目を打ち始めた（品名・重量のどれかが入った）。会社名義の黄条を小札へ畳む合図 */
export function itemsStarted(items: ReadonlyArray<{ productName?: string | null; grossWeight?: string | null; netWeight?: string | null }>): boolean {
  return items.some(i => (i.productName ?? '').trim() !== '' || Number(i.grossWeight || 0) > 0 || Number(i.netWeight || 0) > 0);
}

export interface PlateOwnerQuery { plateNo: string; region: string; plateClass: string; kana: string }

/**
 * 会社名義の車を後端へ聞くかどうか。車号＋地名・分類番号・かなが全部在り、客名が個人として打たれているときだけ。
 * 法人に既になっている・販売・印刷済みでは聞かない（推測しない・裁定 12）。
 */
export function plateOwnerQuery(input: {
  plateNo: string | null | undefined;
  region: string | null | undefined;
  plateClass: string | null | undefined;
  kana: string | null | undefined;
  customerName: string | null | undefined;
  kind: string | null | undefined;
  slipType: string | null | undefined;
  locked: boolean;
}): PlateOwnerQuery | null {
  if (input.locked || input.slipType === 'SALE' || input.kind === 'CORPORATE') return null;
  const plateNo = (input.plateNo ?? '').trim();
  const region = (input.region ?? '').trim();
  const plateClass = (input.plateClass ?? '').trim();
  const kana = (input.kana ?? '').trim();
  if (!/^[0-9]{1,4}$/.test(plateNo) || /^0+$/.test(plateNo) || !region || !plateClass || !kana) return null;
  if (!(input.customerName ?? '').trim()) return null;
  return { plateNo, region, plateClass, kana };
}

export function plateOwnerKey(q: PlateOwnerQuery | null, ownerId: number | null | undefined): string | null {
  if (!q || ownerId == null) return null;
  return `${q.plateNo.replace(/^0+/, '')}|${q.region}|${q.plateClass}|${q.kana}|${ownerId}`;
}

export type CompanyVehicleState = 'hidden' | 'bar' | 'chip';

/**
 * 黄条か小札か。× で閉じた・品目を打ち始めたら小札へ畳む（小札を押せば reopenedKey で再び条）。
 * 押さなければ個人のまま続き、印刷でも聞き直さない（この関数は印刷の門に使わない）。
 */
export function companyVehicleState(input: {
  key: string | null;
  /** 「個人で登録」を押した鍵 → 何も出さない */
  declinedKey: string | null;
  /** × で閉じた鍵 */
  dismissedKey: string | null;
  /** 小札を押して開き直した鍵 */
  reopenedKey: string | null;
  itemsStarted: boolean;
}): CompanyVehicleState {
  const { key } = input;
  if (!key || input.declinedKey === key) return 'hidden';
  if (input.reopenedKey === key) return 'bar';
  if (input.dismissedKey === key || input.itemsStarted) return 'chip';
  return 'bar';
}
