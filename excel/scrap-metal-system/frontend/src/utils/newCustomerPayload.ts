import type { CustomerUpsertRequest, SlipTabState } from '../types';
import { normalizeInvoiceRegistration, validateInvoiceRegistration } from './invoiceRegistration';
import { plateRegionUpdate } from './plateFace';

/**
 * 新規顧客を作る3か所（`components/SlipForm.tsx` の自動登録と顧客登録ボタン、
 * `pages/NewSlip.tsx` の「保存して閉じる」のバッチ）が、手で同じオブジェクトを組んでいて
 * 過去にドリフト事故を起こしている（`NewSlip.tsx` の該当コメント参照）。ここへ1本化する。
 *
 * <p>既存3か所と<b>同じ形</b>を返す（`name` は trim、車牌3項は空文字なら `undefined`、
 * `features: ''`）。ただし<b>地名だけは 2 列に同じ値で入る</b>（下の `plateRegionUpdate` 参照）。そのうえで `pendingInvoiceRegistration` を正規化して
 * <b>妥当なときだけ</b> `invoiceRegistration` を足す（不正・空ならキー自体を付けない
 * ＝ 後端の 400 を踏まない）。この関数を既存3か所へ差し込むのは後続タスク。</p>
 */
export function newCustomerPayload(
  tab: Pick<
    SlipTabState,
    | 'customerName'
    | 'plateNo'
    | 'pendingPlateRegion'
    | 'pendingPlateClass'
    | 'pendingPlateKana'
    | 'pendingInvoiceRegistration'
    | 'pendingInvoiceRegistrationStatus'
    | 'pendingInvoiceRegistrationVerificationSource'
  >,
  /** 🔴 客が OCR で「法人」を選び会社を待っている受付で作る会社（2026-10-10 P0）。区分を CORPORATE にして、
   *  法人格の表記が無い社名（山田商店）でも後端の「法人か」の判定を通し、受付へ指定できるようにする */
  options: { company?: boolean } = {},
): CustomerUpsertRequest {
  // 🔴 地名は customers の<b>2 列</b>（`region` / `plate_region`）に同じ値で入る。
  //    ここは長らく `region: ''` を直書きしていて、後端の `create()` / `toEntity()` は
  //    ミラーしないので、<b>開単頁から作った客は `plate_region` だけが埋まった</b>。
  //    そして地名での検索が読むのは `region` のほう（`CustomerService.advancedWrapper` /
  //    `CustomerMapper` の by-region 系）なので、その客は地名で<b>一生引けない</b>。
  //    2026-09-18 本番実測で 9 人。既存分は V104 が埋め戻す。
  //    2 列同時書きの正本は `plateRegionUpdate()` の 1 か所だけ —— ここで組み直さない。
  const plateRegion = plateRegionUpdate(tab.pendingPlateRegion ?? '');

  const payload: CustomerUpsertRequest = {
    name: tab.customerName.trim(),
    plateNo: tab.plateNo,
    plateRegion: plateRegion.plateRegion || undefined,
    plateClass: tab.pendingPlateClass || undefined,
    plateKana: tab.pendingPlateKana || undefined,
    region: plateRegion.region,
    features: '',
    ...(options.company ? { customerKind: 'CORPORATE' as const } : {}),
  };

  const normalized = normalizeInvoiceRegistration(tab.pendingInvoiceRegistration ?? '');
  if (normalized !== '' && validateInvoiceRegistration(normalized) === null) {
    payload.invoiceRegistration = normalized;
    payload.invoiceRegistrationStatus = tab.pendingInvoiceRegistrationStatus ?? 'UNVERIFIED';
    payload.invoiceRegistrationVerificationSource =
      tab.pendingInvoiceRegistrationVerificationSource ?? 'MANUAL_ENTRY';
    payload.invoiceRegistrationVerificationUpdate = true;
  }

  return payload;
}
