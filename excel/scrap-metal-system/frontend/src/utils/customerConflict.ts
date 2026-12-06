import type { Customer } from '../types';

/**
 * 候補行の鉛筆パネルで名前・ふりがな・車号を直すときの判断（大王裁定 2026-09-16 Q1〜Q3）。
 * JSX に判断を書かないための純関数の置き場。
 *
 * - 名前と車号は<b>別々の PUT</b>。車号の PUT に name を載せると後端は改名と見なして
 *   ふりがなを作り直す（顧客管理の車牌インライン編集と同じ規律、`customerKanaWrite.guard.test.ts`）。
 * - 撞号は後端が `409 CUSTOMER_IDENTITY_CONFLICT` と相手（id・名前・車号・統合済みか）を返す。
 *   画面はそれで「この客を選ぶ／顧客統合へ／元に戻す」を出す。
 */

export interface IdentityDraft {
  name: string;
  kana: string;
  /** ふりがな欄に人が触ったか。触っていなければ送らず、後端に再生成させる */
  kanaTouched: boolean;
  plateNo: string;
}

export interface IdentityPayloads {
  /** 名前（と、人が触ったときだけふりがな）の PUT 本文。変更なしなら undefined */
  name?: { name: string; nameKana?: string };
  /** 4 桁車号の PUT 本文。変更なしなら undefined。**name を載せない** */
  plate?: { plateNo: string };
}

export function draftFromCustomer(c: Pick<Customer, 'name' | 'nameKana' | 'plateNo'> | null | undefined): IdentityDraft {
  return { name: c?.name ?? '', kana: c?.nameKana ?? '', kanaTouched: false, plateNo: c?.plateNo ?? '' };
}

/** 全角数字を半角へ、数字以外を落とし、4 桁で切る（車号欄と同じ癖） */
export function normalizePlateNoDraft(raw: string): string {
  return raw
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[^0-9]/g, '')
    .slice(0, 4);
}

export function plateNoDraftValid(value: string): boolean {
  return /^[0-9]{1,4}$/.test(value);
}

/** 主档の値と草稿を比べ、送る必要のある本文だけを組む。何も変わっていなければ両方 undefined */
export function identityPayloads(
  base: Pick<Customer, 'name' | 'nameKana' | 'plateNo'>,
  draft: IdentityDraft,
): IdentityPayloads {
  const out: IdentityPayloads = {};
  const name = draft.name.trim();
  const kana = draft.kana.trim();
  const nameChanged = name !== (base.name ?? '');
  const kanaChanged = draft.kanaTouched && kana !== (base.nameKana ?? '');
  if (nameChanged) {
    out.name = kanaChanged && kana ? { name, nameKana: kana } : { name };
  } else if (kanaChanged && kana) {
    out.name = { name, nameKana: kana };
  }
  const plateNo = normalizePlateNoDraft(draft.plateNo);
  if (plateNo !== (base.plateNo ?? '')) out.plate = { plateNo };
  return out;
}

export function identityDirty(base: Pick<Customer, 'name' | 'nameKana' | 'plateNo'>, draft: IdentityDraft): boolean {
  const p = identityPayloads(base, draft);
  return Boolean(p.name || p.plate);
}

export interface ConflictRival {
  id: number;
  name?: string;
  plateNo?: string;
  merged?: boolean;
  mergedIntoCustomerId?: number;
}

export interface CustomerIdentityConflict {
  message: string;
  rival: ConflictRival | null;
}

/**
 * 後端の 409（`CustomerIdentityConflictException`）を読む。それ以外（通信断・500・別の 409）は null。
 * axios の型に頼らず形だけを見る — テストの替え玉も同じ形で作れるように。
 */
export function parseCustomerIdentityConflict(err: unknown): CustomerIdentityConflict | null {
  const response = (err as { response?: { status?: number; data?: unknown } } | null | undefined)?.response;
  if (!response || response.status !== 409) return null;
  const data = response.data as { code?: string; message?: string; conflict?: Partial<ConflictRival> } | undefined;
  if (!data || data.code !== 'CUSTOMER_IDENTITY_CONFLICT') return null;
  const rival = data.conflict && typeof data.conflict.id === 'number' ? (data.conflict as ConflictRival) : null;
  return { message: data.message ?? '', rival };
}

/** 選んだ候補の登録車号と、車号欄に打ってある番号が食い違うか（S6・Q2）。両方揃っているときだけ問う */
export function plateMismatch(typedPlateNo: string | undefined, registeredPlateNo: string | undefined): boolean {
  const typed = (typedPlateNo ?? '').trim();
  const registered = (registeredPlateNo ?? '').trim();
  if (!typed || !registered) return false;
  if (!plateNoDraftValid(typed)) return false;
  return typed !== registered;
}

/**
 * 顧客名の行に出す履歴小札の回数（大王裁定 2026-09-16 Q9・草図 S14 の触発点②）。
 *
 * 控えが今のタブの客のものでなければ出さない（別の客の回数を出さない）。
 * 実績は通算（{@code totalTransactions}）を優先し、9/1 のリセットで 0 に戻った客は
 * archive を含む直近 12 か月（{@code visitCount12m}）で代用する。どちらも無ければ null＝出さない。
 */
export function activeCustomerEvidenceCount(
  evidence: { customerId: number; totalTransactions?: number; visitCount12m?: number } | null | undefined,
  tabCustomerId: number | null | undefined,
): number | null {
  if (!evidence || tabCustomerId == null || evidence.customerId !== tabCustomerId) return null;
  const total = evidence.totalTransactions ?? 0;
  if (total > 0) return total;
  const recent = evidence.visitCount12m ?? 0;
  return recent > 0 ? recent : null;
}
