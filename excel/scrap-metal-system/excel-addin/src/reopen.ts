/**
 * 「この伝票を直す」（統括窗 11-18・大王 草稿 v3「照这版做」・裁定 266「可改范围＝和 Web 一样」）。
 *
 *  - 台帳で同期済の行を選んで押す → 系統の今の伝票（lookup）から下書きを作り、大窓の標签で開く
 *  - 直し中の下書きは「台帳に入っていない」扱い（打てる）。番号と元の版は draft.edit
 *  - 保存: その伝票の行を未同期で書き直す（番号・元の日付・元の版・clientId はそのまま）→ 補発が PUT
 *  - Excel では直さない: 作廃・記入済（完了・直すときは Web で）・後日払い・続き伝票（束の直しは Web で）
 *  - Excel が触らない欄（地域・分類・かな・担当・日付）は送る直前に系統の今の値をそのまま返す
 *    （送らないと後端の diff に偽の差が出る・Web の値を消す）
 */
import { CHECK, PENDING, SYNCED, draftToRows, slipKeyOf, type Row } from './ledger';
import { isSlipLine, toCreateRequest, type Draft, type PaymentMethod } from './model';
import { ROWS_PER_SLIP } from './continuation';
import { DONE, PICK, VOIDED, type WebSlip } from './webPull';

export interface Reopen { slipNo?: number; pick?: boolean; error?: string }

/** 台帳の idx 行の伝票を直せるか。要選択は「どちらの版か選ぶ」へ回す */
export function ledgerBlock(rows: Row[], idx: number | undefined): Reopen {
  if (idx == null || !rows[idx]) return { error: '伝票台帳で、直したい伝票の行を選んでから押してください' };
  const r = rows[idx];
  const key = slipKeyOf(r.伝票番号);
  if (key == null) return { error: 'この行には伝票番号がありません' };
  if (typeof key === 'string') return { error: `仮番 ${key} はまだ系統に入っていません。入って正式番号になってから直せます` };
  const st = String(r.状態 ?? '').trim();
  if (st === PICK) return { slipNo: key, pick: true };
  if (st === SYNCED) return { slipNo: key };
  if (st === PENDING || st === '') return { error: `No.${key} はまだ系統に送っていません。送れてから直せます` };
  if (st === CHECK) return { error: `No.${key} は要確認です（最後エラーの理由を見て Web で直してください）` };
  if (st === VOIDED) return { error: `No.${key} は作廃されています。直せません` };
  if (st === DONE) return { error: `No.${key} は出納帳に記入済み（完了）です。直すときは Web で` };
  return { error: `No.${key} の状態「${st}」では直せません` };
}

/** 系統の今の伝票を Excel で直してよいか（groupSize＝続き伝票の束の枚数・無ければ 1） */
export function webBlock(s: WebSlip, groupSize: number): string | undefined {
  if (s.status === 'VOID') return `No.${s.slipNo} は Web で作廃されています。直せません`;
  if (s.status === 'LEDGER_CONFIRMED') return `No.${s.slipNo} は出納帳に記入済み（完了）です。直すときは Web で`;
  if (s.paymentMethod === 'PAY_LATER') return `No.${s.slipNo} は後日払いです（支払予定日は Excel で扱えません）。直すときは Web で`;
  if (s.continuationOfSlipId != null || groupSize > 1) return `No.${s.slipNo} は続き伝票です。続き伝票の直しは Web で`;
  return undefined;
}

const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v));

/** 系統の伝票 → 直す下書き（打てる状態）。単価は打った値として持つ（区分を切り替えても付け替えない） */
export function reopenDraft(s: WebSlip, clientId: string): Draft {
  const type = s.slipType === 'SALE' ? 'SALE' : 'PURCHASE';
  return {
    clientId,
    customerId: s.customerId ?? undefined,
    customerName: String(s.customerName ?? ''),
    plateNo: String(s.plateNo ?? ''),
    slipType: type,
    paymentMethod: (s.paymentMethod ?? 'CASH') as PaymentMethod,
    remarks: s.remarks ?? undefined,
    taxRate: type === 'SALE' && s.taxRate != null && s.taxRate !== '' ? Number(s.taxRate) : undefined,
    lines: (s.items ?? []).map((it) => ({
      productId: it.productId ?? undefined, productName: String(it.productName ?? ''),
      gross: n(it.grossWeight), tare: n(it.emptyWeight), dustRate: n(it.dustRate), weightDeduction: n(it.weightDeduction),
      unitPrice: n(it.unitPrice), priceByHand: true,
    })),
    edit: { slipNo: s.slipNo, baseVersion: s.version, date: String(s.transactionDate ?? '').slice(0, 10) },
  };
}

/** PUT /excel/slips/{no} の slip。Excel が触らない欄は系統の今（cur）の値 */
export function editRequest(d: Draft, cur: WebSlip) {
  return {
    ...toCreateRequest(d, null, String(cur.transactionDate ?? '')),
    transactionDate: cur.transactionDate ?? undefined,
    region: cur.region ?? undefined,
    plateRegion: cur.plateRegion ?? undefined,
    plateClass: cur.plateClass ?? undefined,
    plateKana: cur.plateKana ?? undefined,
    operatorName: cur.operatorName ?? undefined,
  };
}

/** 直しを保存: その伝票の新しい行（未同期・番号・元の日付・元の版・clientId はそのまま・仮番列は元の行のまま） */
export function editRows(d: Draft, old: Row[]): Row[] {
  const e = d.edit!;
  const prov = old.find((r) => String(r.仮番 ?? '').trim())?.仮番 ?? '';
  return draftToRows({ ...d, edit: undefined }, e.slipNo, e.date).map((r) => ({ ...r, version: e.baseVersion, 仮番: prov, 最後の変更: '' }));
}

/** 直しの保存を止める理由（無ければ undefined）。7 行を超えると続き伝票に分かれる → Web で */
export function editSaveError(d: Draft): string | undefined {
  if (!d.edit) return undefined;
  const lines = d.lines.filter(isSlipLine).length;
  if (lines > ROWS_PER_SLIP) return `直しで ${lines} 行になりました。1 枚は ${ROWS_PER_SLIP} 行までです（続き伝票になる直しは Web で）`;
  return undefined;
}
