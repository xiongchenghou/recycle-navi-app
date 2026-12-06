/**
 * 顧客主档の「本人情報 5 項目」を、<b>欠けたら型エラーになる形</b>で組む（便6・2026-09-20）。
 *
 * <h2>🔴 なぜ関数にするか</h2>
 *
 * <p>後端はこのフラグが立った便で <b>5 列を 1 回の UpdateWrapper で書く</b>。
 * 渡さなかった列は「指定なし」ではなく <b>NULL で上書き</b>される。</p>
 *
 * <p>V111（便6・E-3）で郵便番号と電話が増えたとき、送り手 2 か所（顧客編集フォームと
 * 詳細モーダルのインライン編集）が<b>3 項目のまま</b>だった —— つまり住所を直して保存する
 * たびに、受付で埋めた電話が黙って消える。例外もテストの赤も出ない
 * （`last-hop-never-connected` と同じ形）。</p>
 *
 * <p>だから護衛（文字列を数える試験）ではなく、<b>間違った形を作れなく</b>する:
 * この関数は 5 項目すべてを必須で受け取る。列が増えたら
 * {@link ProfileFieldValues} に足すだけで、送り手は<b>コンパイルが通らなくなる</b>。</p>
 */
export interface ProfileFieldValues {
  address: string | null;
  birthDate: string | null;
  idDocumentNo: string | null;
  postalCode: string | null;
  phone: string | null;
}

export type ProfileFieldsPatch = ProfileFieldValues & { profileFieldsUpdate: true };

/** 空文字は null（＝クリア）へ寄せる。後端の「空欄」判定と形を合わせる。 */
function orNull(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
}

/**
 * 5 項目を揃えて送る形にする。<b>1 項目でも省くと型エラー</b>。
 *
 * @param values いま画面が持っている 5 項目。変えない項目も<b>現在値を渡す</b>
 *               （渡さない＝クリア、なので「触らない」という選択肢は無い）
 */
export function profileFieldsPatch(values: ProfileFieldValues): ProfileFieldsPatch {
  return {
    profileFieldsUpdate: true,
    address: orNull(values.address),
    birthDate: orNull(values.birthDate),
    idDocumentNo: orNull(values.idDocumentNo),
    postalCode: orNull(values.postalCode),
    phone: orNull(values.phone),
  };
}

/**
 * 顧客からそのまま 5 項目を読む（詳細モーダルのように「1 項目だけ直す」ときの土台）。
 *
 * <p>受け取る型は<b>構造で書く</b> —— `Customer` と `CustomerDetail` は別の型で、
 * 同じ 5 項目を持つのに互いに代入できない（`createdAt` の null 許容が違う）。</p>
 */
export function profileFieldsOf(customer: Partial<ProfileFieldValues>): ProfileFieldValues {
  return {
    address: customer.address ?? null,
    birthDate: customer.birthDate ?? null,
    idDocumentNo: customer.idDocumentNo ?? null,
    postalCode: customer.postalCode ?? null,
    phone: customer.phone ?? null,
  };
}
