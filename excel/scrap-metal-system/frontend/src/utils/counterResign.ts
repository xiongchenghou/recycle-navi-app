/**
 * 署名後に客が資料を直したときの「署名し直し」の案内（D 草稿 VXmrUpEZU5MbVSzHnR9LxC・大王 2026-10-15 承認・#853 の続き）。
 *
 * <ul>
 *   <li>平板 ②: 署名済み・印刷前に確認頁へ戻った客へ「変えたら署名し直し」（黄）／変えたら「次に署名し直し」（橙）</li>
 *   <li>平板 ③: 印刷済みなら確認頁の修正を押させず、理由と出口（係員）を言う（灰）</li>
 *   <li>🔴 「変えたか」は後端の証件の道の確定（{@code CounterPartyRegistrationService.confirm}）と<b>同じ口径</b>で決める。
 *       ずれると、画面は「署名はそのまま」と言ったのに後端が署名を無効にする（あるいはその逆）</li>
 *   <li>案内だけ。印刷・確定の門は何も変えない（大王「宁可错了也不能挡营业」）</li>
 * </ul>
 */

/**
 * 後端 {@code CounterPartyRegistrationService.confirm} が「同じ内容」と見る物（＝署名を無効にしない範囲）。
 * 🔴 証件の道の確定は申告全体ではなく<b>確定した本人</b>（{@code confirmedPerson}: 氏名・住所・電話・職業）と
 * 法人の会社の写し（電話を直した分）だけを比べる。年齢・車番・「とばした」印・時刻を変えても署名はそのまま。
 * 申告全体で比べると、後端が署名を残すのに画面が「署名し直し」と言ってしまう。
 */
type Declared = Record<string, unknown> & { company?: { phone?: unknown } };
type Person = { name: string; address: string; phone: string; occupation: string; companyPhone: string | null };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

function person(raw: unknown, carriedCompanyPhone: string | null): Person {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Declared;
  const corporate = d.party === 'CORPORATE' || d.registrationKind === 'CORPORATE';
  return {
    name: text(d.name),
    address: text(d.address),
    phone: text(d.phone),
    // 後端は法人の職業を本人に載せない
    occupation: corporate ? '' : text(d.occupation),
    // 直していない確定は、前に直した会社電話を後端が引き継ぐ（同じ会社のとき）
    companyPhone: !corporate ? null : d.companyPhoneEdited === true ? text(d.company?.phone) : carriedCompanyPhone,
  };
}

/** 案内で名前を挙げる欄。確認頁の行と同じ単位 */
export type CounterResignField = 'name' | 'address' | 'phone' | 'other';

/**
 * 署名した申告と、いま確定すれば送る申告の違う欄。空＝同じ内容（後端は署名を無効にしない）。
 * 職業・会社電話の違いは {@code other} にまとめる —— 後端はそれでも無効にするので、「変えていない」とは言わない。
 */
export function counterResignChangedFields(signed: unknown, current: unknown): CounterResignField[] {
  const before = person(signed, null);
  const after = person(current, before.companyPhone);
  const changed: CounterResignField[] = [];
  if (before.name !== after.name) changed.push('name');
  if (before.address !== after.address) changed.push('address');
  if (before.phone !== after.phone) changed.push('phone');
  if (before.occupation !== after.occupation || before.companyPhone !== after.companyPhone) changed.push('other');
  return changed;
}

export type CounterResignNotice =
  | { kind: 'none' }
  /** ③ 印刷済み: 修正・登録形式・「私ではありません」を押させない（「この内容で進む」は押せる） */
  | { kind: 'printed' }
  /** ②-a 署名済みで戻ってきた・まだ何も変えていない（黄） */
  | { kind: 'signed' }
  /** ②-b 変えた → 次に署名し直し（橙）。`fields` の行は淡い黄の地 */
  | { kind: 'edited'; fields: CounterResignField[] };

/**
 * 確認頁の帯。
 *
 * @param signedDeclared 署名が生きているときだけ、その署名の申告（後端が返した物）。署名していない・無効にした後は null
 * @param printed        受付が伝票へ結ばれた（後端 {@code ClaimedSession.printed}）
 */
export function counterResignNotice(input: {
  signedDeclared: unknown | null;
  current: unknown;
  printed: boolean | null | undefined;
}): CounterResignNotice {
  if (input.printed === true) return { kind: 'printed' };
  if (input.signedDeclared == null) return { kind: 'none' };
  const fields = counterResignChangedFields(input.signedDeclared, input.current);
  return fields.length === 0 ? { kind: 'signed' } : { kind: 'edited', fields };
}

/**
 * 署名の頁の橙帯（②-c）: 前の署名を無効にしたことがあり、いま生きている署名が無いときだけ。
 * 印（{@code signatureRevision}）は署名し直した後も残るので、署名が生きていれば出さない。
 */
export function counterResignSignBanner(displayJson: string | null | undefined, signatureLive: boolean): boolean {
  if (signatureLive) return false;
  try {
    const mark = JSON.parse(displayJson || '{}')?.signatureRevision;
    return typeof mark?.voidedAt === 'string' && mark.voidedAt.length > 0;
  } catch { return false; }
}

/** 後端 {@code CounterSignatureRevision.PRINTED_MESSAGE}。後端は印刷済みを専用の符号でなく、この文言の 409 で断る */
const PRINTED_MESSAGE = '印刷済みのため変更できません';

/**
 * 「印刷済みのため変更できません」の断り（平板 ③）。これは何度送っても同じ答えなので「再試行」を出さず、
 * 灰帯で理由と出口（係員）を言い、「この内容で進む」は明細へ戻す。
 */
export function isCounterPrintedRefusal(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { message?: unknown } } } | null)?.response;
  return response?.status === 409 && response.data?.message === PRINTED_MESSAGE;
}
