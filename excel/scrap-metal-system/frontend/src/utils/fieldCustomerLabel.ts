/**
 * 外場に見せる客の名（2.0 裁定・任務 3・後端 POST /shared-work/customer-label・extras.customerLabel）。
 * PC のタブの客名（主档から選んだ名も手で打った名も）を名前だけ送る。電話・住所は送らない。客を消したら null（外場は何も出さない・枠は残す＝裁定 111）。
 * 形は後端 FieldLaunchService.customerLabelOf と同じ値になるよう揃える —— ずれると「後端の名 ≠ 送る名」が毎周続き、送り続ける。
 */
export const FIELD_CUSTOMER_LABEL_MAX = 64;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

export function fieldCustomerLabelOf(name: string | null | undefined): string | null {
  // 後端は制御文字を 400 で断る。断られると同じ名を送り続けるので、ここで空白にする
  const t = (name ?? '').replace(CONTROL, ' ').trim();
  if (t === '') return null;
  const cps = [...t];
  // 符号点で切る（サロゲートを割らない）。切った後の空白も落とす（後端も strip する）
  return cps.length > FIELD_CUSTOMER_LABEL_MAX ? cps.slice(0, FIELD_CUSTOMER_LABEL_MAX).join('').trim() : t;
}

/**
 * 本機のタブの名が変わったか（＝送る理由があるか）。後端の名とは比べない —— 外場の来場はログイン中の全 PC にタブが開くので、
 * 「後端と違えば送る」だと客の空いた別の PC が他の PC の付けた名を消し、2 台が 3 秒ごとに書き合う（A #1567 RETURN）。
 * 初めて見たタブは名がある時だけ（外場へ回した直後・PC を開き直した時の名を届ける。空の名で他の PC の名を消さない）
 */
export function fieldCustomerLabelChanged(seen: boolean, previous: string | null | undefined, local: string | null): boolean {
  return seen ? (previous ?? null) !== local : local !== null;
}
