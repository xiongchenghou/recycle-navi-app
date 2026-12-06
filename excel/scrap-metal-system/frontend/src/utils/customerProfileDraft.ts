import type { CustomerDetail, CustomerUpsertRequest } from '../types';
import { profileFieldsPatch } from './customerProfileFields';
import { platePatch } from './plateFace';
import { resolveInvoiceCommit } from './invoiceRegistration';
import { customerKindToPayload } from './customerKind';

/**
 * 顧客詳細の「編集」（大王 2026-10-25 客户页改版 ⑥・草稿 C）—— 平時は只読、押すと<b>整块</b>を直し、
 * <b>保存 1 回・取消 1 回</b>。ここは「画面が持つ下書き」と「1 本の PUT」の間の純関数だけを置く
 * （判断を JSX に書かない・並行窓口の作法 ⑦）。
 *
 * <h2>1 本にまとめてよい理由</h2>
 * 後端 `CustomerService.update` は 1 つの DTO から、氏名・車牌・登録番号・本人情報 5 項目（`profileFieldsUpdate`）・
 * 顧客区分（`customerKindUpdate`）を<b>それぞれ別の条件で</b>書く。だから変わった組だけを 1 本に載せればよい。
 *
 * <h2>🔴 守っている約束（旧インライン編集から引き継いだもの）</h2>
 * <ul>
 *   <li>本人情報 5 項目は<b>どれか 1 つでも変わったら 5 つとも</b>送る（{@link profilePatchOf}・欠けた列は NULL になる）</li>
 *   <li>顧客区分は専用のフラグでだけ書く。本人情報の経路へ混ぜない（{@link kindPatchOf}・OCR の反映で区分が消える）</li>
 *   <li>「推定に任せる」（空）は null を送る＝人が付けた印を外す</li>
 *   <li>登録番号は全角・括弧・ハイフンを均してから T+13 桁を確かめる。形が違えば送らず編集のまま留める</li>
 *   <li>車牌の空文字は「消す」として載せる（undefined だと後端へ届かない）・地名は plateRegion と region を揃えて書く</li>
 *   <li>何も変わっていなければ送らない</li>
 * </ul>
 */
export interface CustomerProfileDraft {
  name: string;
  nameKana: string;
  /** '' ＝ 推定に任せる（人が選んでいない） */
  customerKind: string;
  region: string;
  plateClass: string;
  plateKana: string;
  plateNo: string;
  phone: string;
  postalCode: string;
  address: string;
  birthDate: string;
  idDocumentNo: string;
  invoiceRegistration: string;
  /** 屋号（個人事業主だけ画面に出る・V192〔仮番〕）。空にして保存すれば外れる */
  tradeName: string;
}

export type DraftField = keyof CustomerProfileDraft;

type DetailLike = Pick<CustomerDetail,
  'name' | 'nameKana' | 'customerKind' | 'region' | 'plateRegion' | 'plateClass' | 'plateKana' | 'plateNo'
  | 'phone' | 'postalCode' | 'address' | 'birthDate' | 'idDocumentNo' | 'invoiceRegistration' | 'tradeName'>;

const PLATE_FIELDS = ['region', 'plateClass', 'plateKana', 'plateNo'] as const;
const PROFILE_FIELDS = ['address', 'birthDate', 'idDocumentNo', 'postalCode', 'phone'] as const;

/** 画面が今見せている値から下書きを作る。地名は plateRegion を先に読む（旧 region は Excel 時代の写し） */
export function draftFromDetail(d: DetailLike): CustomerProfileDraft {
  return {
    name: d.name ?? '',
    nameKana: d.nameKana ?? '',
    customerKind: d.customerKind ?? '',
    region: d.plateRegion || d.region || '',
    plateClass: d.plateClass ?? '',
    plateKana: d.plateKana ?? '',
    plateNo: d.plateNo ?? '',
    phone: d.phone ?? '',
    postalCode: d.postalCode ?? '',
    address: d.address ?? '',
    birthDate: d.birthDate ?? '',
    idDocumentNo: d.idDocumentNo ?? '',
    invoiceRegistration: d.invoiceRegistration ?? '',
    tradeName: d.tradeName ?? '',
  };
}

/** 前後の空白だけの違いは「変わった」と数えない（保存しても同じ値になる） */
export function changedDraftFields(base: CustomerProfileDraft, draft: CustomerProfileDraft): DraftField[] {
  return (Object.keys(base) as DraftField[]).filter((k) => base[k].trim() !== draft[k].trim());
}

/** 本人情報 5 項目。どれか 1 つが変わったら 5 つとも今の下書きで送る */
export function profilePatchOf(draft: CustomerProfileDraft): ReturnType<typeof profileFieldsPatch> {
  return profileFieldsPatch({
    address: draft.address,
    birthDate: draft.birthDate,
    idDocumentNo: draft.idDocumentNo,
    postalCode: draft.postalCode,
    phone: draft.phone,
  });
}

/** 顧客区分だけの書き込み。🔴 profileFieldsUpdate をここへ足さない */
export function kindPatchOf(raw: string): Pick<CustomerUpsertRequest, 'customerKindUpdate' | 'customerKind'> {
  return { customerKindUpdate: true, customerKind: customerKindToPayload(raw) };
}

export type ProfileCommit =
  | { ok: true; changed: DraftField[]; patch: CustomerUpsertRequest; applied: Partial<CustomerDetail> }
  | { ok: false; reason: 'nameRequired' | 'registrationInvalid' };

const FLAGS = new Set(['profileFieldsUpdate', 'customerKindUpdate']);

/**
 * 下書きを 1 本の PUT へ。`applied` は「保存が通ったら画面へ反映する値」（意図フラグを除いた patch）。
 * 後端の応答に顧客が載っていればそちらが勝つ（呼ぶ側が後から重ねる）。
 */
export function buildProfileCommit(base: CustomerProfileDraft, draft: CustomerProfileDraft): ProfileCommit {
  const changed = changedDraftFields(base, draft);
  const has = (f: DraftField) => changed.includes(f);
  const patch: CustomerUpsertRequest = {};

  if (has('name')) {
    const name = draft.name.trim();
    if (!name) return { ok: false, reason: 'nameRequired' };
    patch.name = name;
  }
  // 後端はフリガナが空なら書かない（空で上書きして消す口は無い）—— 空にしたときは送らない
  if (has('nameKana') && draft.nameKana.trim()) patch.nameKana = draft.nameKana.trim();

  if (has('invoiceRegistration')) {
    const commit = resolveInvoiceCommit(draft.invoiceRegistration, base.invoiceRegistration);
    if (commit.action === 'reject') return { ok: false, reason: 'registrationInvalid' };
    if (commit.action === 'save') patch.invoiceRegistration = commit.value;
  }

  // 屋号: 後端は null＝触らない・空文字＝外す（`CustomerService.update`）。だから空にしたときも空文字で送る
  if (has('tradeName')) patch.tradeName = draft.tradeName.trim();

  for (const f of PLATE_FIELDS) {
    if (has(f)) Object.assign(patch, platePatch(f, draft[f].trim()));
  }

  if (PROFILE_FIELDS.some(has)) Object.assign(patch, profilePatchOf(draft));

  if (has('customerKind')) Object.assign(patch, kindPatchOf(draft.customerKind));

  const applied = Object.fromEntries(Object.entries(patch).filter(([k]) => !FLAGS.has(k))) as Partial<CustomerDetail>;
  return { ok: true, changed, patch, applied };
}

/** 満年齢（生年月日が読めなければ null）。表示だけに使う */
export function ageOn(birthDate: string | null | undefined, today: Date = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate ?? '');
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < mo || (today.getMonth() + 1 === mo && today.getDate() < d)) age--;
  return age >= 0 && age < 150 ? age : null;
}
