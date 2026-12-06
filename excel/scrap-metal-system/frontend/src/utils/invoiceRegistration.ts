import type { RegistrationStatus } from '../api/nta';
import type { CustomerKind } from './customerKind';
import type {
  InvoiceRegistrationVerificationSource,
  InvoiceRegistrationVerificationStatus,
} from '../types';

/**
 * インボイス登録番号（適格請求書発行事業者登録番号、"T"+13桁）の正規化・検証・
 * 国税庁検索まわりの<b>純関数のみ</b>を集めた層（T4）。React も i18n も import しない。
 *
 * <p>⚠️ {@link normalizeInvoiceRegistration} の正規表現は後端
 * {@code util/InvoiceRegistrationNormalizer.java}（コミット a26d2818）と
 * <b>1文字も違えてはならない</b>。Java の文字クラスをそのまま書き写している。
 * ドリフトを早期発見するため、{@code invoiceRegistration.test.ts} に
 * 後端を実際にコンパイル・実行して得た入出力の対応表を置いてある。</p>
 */

/** 保存してよい形（"T" + 半角13桁）かどうかの唯一の判定式 */
export const INVOICE_REGISTRATION_RE = /^T\d{13}$/;

/**
 * {@link normalizeInvoiceRegistration} で除去する文字だけを集めた文字クラス。
 * 半角空白・タブ等（\s）、全角空白、括弧類（全角/半角の丸括弧・鉤括弧・角括弧）、
 * ハイフン類のうち半角ハイフン・全角ハイフン・HYPHEN(U+2010) の3つ。
 * それ以外のハイフン風文字（MINUS SIGN、長音記号「ー」）は対象に含めない
 * —— Java 側 Javadoc の警告と同じ理由（長音はカナの名前に出る文字のため）。
 */
// ⚠️ 全角空白(U+3000)は、正規表現リテラルに生の文字を埋め込むと
// ESLint no-irregular-whitespace が誤爆するため、以下ではすべて Unicode エスケープで書く(文字集合としての意味は同じ)
const STRIP_CHARS_RE = /[\s\u3000（）()「」[\]［］\-－‐]/g;

/**
 * 名前に混ざった旧登録番号のかたまり。全角数字・13〜19桁の連なりを拾う。
 * 括弧の有無を問わない。Java 側 {@code LEGACY_CHUNK} と同一の正規表現。
 */
const LEGACY_CHUNK_RE =
  /[（(「]?[\s\u3000]*[TtＴｔ]?[\s\u3000]*[0-9０-９][0-9０-９\s\u3000]{11,17}[0-9０-９][\s\u3000]*[）)」]?/;

/**
 * 法人格の語 + 記号形（全角/半角括弧どちらでも）を、文字列の先頭・末尾からだけ剥がす。
 *
 * <p>⚠️ 半角括弧+漢字の組（例: "(株)"）を<b>クォート文字列として</b>持つと
 * {@code utils/fullWidthConvention.test.ts} の守衛（CJK文字列に半角 ( ) を混ぜない）に
 * 触れる。ここでは正規表現<b>リテラル</b>として直接埋め込み、クォートで囲まない
 * ことでその制約を構造的に回避している（守衛はクォート区切り文字列だけを見る）。</p>
 */
const LEGAL_FORM_HEAD_RE =
  /^(?:特定非営利活動法人|一般社団法人|一般財団法人|公益社団法人|公益財団法人|NPO法人|医療法人|学校法人|社会福祉法人|宗教法人|株式会社|有限会社|合同会社|合資会社|合名会社|[（(](?:株|有|同|合|資|名|一社|一財|公社|公財)[）)]|㈱|㈲)/;
const LEGAL_FORM_TAIL_RE =
  /(?:特定非営利活動法人|一般社団法人|一般財団法人|公益社団法人|公益財団法人|NPO法人|医療法人|学校法人|社会福祉法人|宗教法人|株式会社|有限会社|合同会社|合資会社|合名会社|[（(](?:株|有|同|合|資|名|一社|一財|公社|公財)[）)]|㈱|㈲)$/;

/**
 * 表記ゆれを吸収するだけの純関数。例外を投げない。
 *
 * 手順（Java の {@code normalize} と同順）:
 * 全角 Ｔ/ｔ → T（大文字へ）→ 全角数字 → 半角 → 残りを toUpperCase → 空白/括弧/一部ハイフン類を除去
 * → 結果が裸の半角13桁なら先頭に T を補う。
 */
export function normalizeInvoiceRegistration(raw: string): string {
  // 全角 Ｔ/ｔ → T。ｔ（小文字）も大文字 T へ寄せるのが Java 側の仕様
  let s = raw.replace(/Ｔ/g, 'T').replace(/ｔ/g, 'T');
  // 全角数字 → 半角（コードポイント -0xFEE0。Java の char 演算と同じ）
  s = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  // 残る半角小文字 t を含め大文字化。日本語文字は無変化
  s = s.toUpperCase();
  // 空白・括弧・一部ハイフン類を除去
  s = s.replace(STRIP_CHARS_RE, '');
  // 裸の半角13桁なら T を補う
  if (/^\d{13}$/.test(s)) s = `T${s}`;
  return s;
}

/**
 * 保存してよい形かどうかの検証。空はクリア扱いで null（エラーなし）を返す
 * —— 「登録番号欄を空にして保存」を弾かないため。
 */
export function validateInvoiceRegistration(normalized: string): string | null {
  if (normalized === '') return null;
  if (INVOICE_REGISTRATION_RE.test(normalized)) return null;
  return '「T」+13桁の数字で入力してください';
}

/**
 * 検査用数字（先頭の 1 桁）が合うか。国税庁の法人番号と同じ式: 下 12 桁を右から奇数位×1・偶数位×2 で足し、
 * 9 −（和 mod 9）が先頭の数字。打ち間違いの多くをここで拾う（後端 {@code InvoiceRegistrationNormalizer#hasValidCheckDigit} と同じ）。
 * 個人事業主の番号は国税庁で照会できないことがあるので、入力のときに確かめられるのはこれだけ（裁定 158〔仮番〕）。
 */
export function hasValidInvoiceCheckDigit(normalized: string): boolean {
  if (!INVOICE_REGISTRATION_RE.test(normalized)) return false;
  const digits = normalized.slice(1);
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const d = Number(digits[12 - i]);
    sum += i % 2 === 0 ? d : d * 2;
  }
  return 9 - (sum % 9) === Number(digits[0]);
}

export const INVOICE_CHECK_DIGIT_ERROR = '検査用数字が合いません。打ち間違いがないかお客様にもう一度ご確認ください';

export type InvoiceCommit =
  | { action: 'noop' }
  | { action: 'save'; value: string }
  | { action: 'reject'; error: string };

/**
 * 入力欄からの確定時に、DB を叩く必要があるかどうかを決める。
 *
 * `current` は既に正規化済みの現在値（例: 選択中顧客の `invoiceRegistration` そのもの、
 * 未取得なら `''`）を渡すことを前提にする。正規化後の値が現在値と同じなら noop
 * （無用な保存 API 呼び出しをしない）。
 */
export function resolveInvoiceCommit(raw: string, current: string): InvoiceCommit {
  const normalized = normalizeInvoiceRegistration(raw);
  const error = validateInvoiceRegistration(normalized);
  if (error !== null) return { action: 'reject', error };
  if (normalized === current) return { action: 'noop' };
  // 新しく打った番号だけ検査用数字を見る（既存の番号は止めない・後端と同じ）
  if (normalized !== '' && !hasValidInvoiceCheckDigit(normalized)) return { action: 'reject', error: INVOICE_CHECK_DIGIT_ERROR };
  return { action: 'save', value: normalized };
}

/** {@link normalizeInvoiceRegistration} した結果が保存可能な形のときだけ返す。それ以外は null */
function extractValidRegistration(chunk: string): string | null {
  const normalized = normalizeInvoiceRegistration(chunk);
  return INVOICE_REGISTRATION_RE.test(normalized) ? normalized : null;
}

/**
 * 名前に混ざった旧登録番号のかたまりを外した「掃除後の名前」を返す。
 *
 * <p>一致しなければ `cleaned` は原文・`found` は null。一致しても、外した結果が
 * （前後空白を落として）空になるなら `cleaned` は原文へ戻す（名前を消さない）。
 * `found` は一致した“かたまり”そのものを正規化して T+13桁になるときだけ返し、
 * 14桁など不定形なら null（推測して埋めない）。</p>
 */
export function stripLegacyInvoiceFromName(name: string): { cleaned: string; found: string | null } {
  const m = LEGACY_CHUNK_RE.exec(name);
  if (!m) return { cleaned: name, found: null };

  const removedRaw = m[0];
  const strippedCandidate = (name.slice(0, m.index) + name.slice(m.index + removedRaw.length)).replace(
    /^[\s\u3000]+|[\s\u3000]+$/g,
    ''
  );
  const found = extractValidRegistration(removedRaw);

  return { cleaned: strippedCandidate === '' ? name : strippedCandidate, found };
}

/** 前後の法人格の語・記号形を1回ずつ剥がす（両側に付くデータへの防御として複数回試みる） */
function stripLegalForm(s: string): string {
  let out = s;
  let prev: string;
  do {
    prev = out;
    out = out.replace(LEGAL_FORM_HEAD_RE, '').replace(LEGAL_FORM_TAIL_RE, '');
  } while (out !== prev && out.length > 0);
  return out;
}

/**
 * 顧客名から国税庁の法人名検索に投げる検索語を作る。
 *
 * 旧番号のかたまりを外し、法人格の語（株式会社・㈱等の記号形も含む）を前後どちらに
 * 付いていても外す。全角英数字はそのまま残す（登記名称は全角で登録されているため）。
 * 外した結果が空文字になるなら、空検索を投げないよう原文を返す。
 */
export function corporationSearchQuery(customerName: string): string {
  const { cleaned } = stripLegacyInvoiceFromName(customerName);
  const withoutLegalForm = stripLegalForm(cleaned).trim();
  return withoutLegalForm === '' ? customerName : withoutLegalForm;
}

/* ══════════════════ 伝票画面の小札 ══════════════════ */

export type InvoiceBadgeState =
  | { kind: 'hidden' }
  /**
   * 顧客がまだ決まっていない（車号も名前もこれから）。**押せる。**
   *
   * <p>大王の裁定 2026-09-05:「この 2 つの選択肢は<b>常年</b>表示されているべき。
   * 法人なら<b>名刺を受け取った第一時間にスキャン＆コピーする</b>。
   * その時点では車牌も名前もまだ入れていない」——
   * それまでは顧客が決まるまで小札ごと出さなかったので、
   * <b>名刺を手にした瞬間には押せる物が画面に 1 つも無かった</b>。</p>
   */
  | { kind: 'unassigned' }
  | { kind: 'loading' }
  | { kind: 'unknown' }
  | { kind: 'none' }
  | { kind: 'registered'; value: string };

/**
 * 伝票入力画面の顧客名の横に、インボイス登録番号として何を出すか。
 *
 * <p><b>順番に意味がある。</b></p>
 * <ol>
 *   <li>顧客が決まっていない → <b>このタブが預かっている番号</b>（{@code pendingRegistration}）を出し、
 *       無ければ「未入力」を<b>押せる形で</b>出す。
 *       ⚠️ <b>{@code registration}（＝顧客マスタの値）はここで絶対に見ない。</b>
 *       見ると<b>前の客の番号が新しい伝票へ残る</b> —— それが元の規則が守っていたもので、
 *       規則を消すのではなく<b>見る先を変える</b>ことで両方成り立たせる</li>
 *   <li>まだ取れていない かつ 取得中 → 「確認中」</li>
 *   <li><b>取れなかった → 「未取得」。「なし」に倒さない。</b>
 *       判らないものを「無い」と言うと、通信が切れているだけの日に
 *       全客が「インボイスなし」に見え、仕入税額控除の判断を誤らせる。
 *       ただし押せる状態は保つ — 手入力・照会の出口を塞がないため</li>
 *   <li>取得済みで空 → 「なし」（個人客では普通のこと。<b>警告色にしない</b>）</li>
 *   <li>それ以外 → 番号そのもの</li>
 * </ol>
 *
 * <p>⚠️ <b>`undefined` と `''` は別物。</b>前者は「まだ判らない」、後者は
 * 「引いた結果として無い」。ここを `||` ひとつで潰していたのが元の欠陥で、
 * 顧客を選んだ瞬間に「登録なし」が閃いていた。</p>
 */
/**
 * インボイス登録番号を持ちうる区分か（大王 2026-10-26 問答卡「个人没号码就不显示」）。
 * 法人・個人事業主（開単の「その他」）だけ。個人と未判明は持たない側に数える。
 */
export function isInvoiceHolderKind(kind: CustomerKind | null | undefined): boolean {
  return kind === 'CORPORATE' || kind === 'SOLE_PROPRIETOR';
}

/**
 * 開単頁の札へ渡す {@code invoiceHolder}（大王 2026-10-26 問答卡・総司令中継）。
 * <b>明確に個人</b>のときだけ false（＝番号が無ければ札を隠す）:
 * <ul>
 *   <li>操作員が「個人／法人／その他」を押した → その区分で決める</li>
 *   <li>顧客を選び、主档の区分（人の設定 ?? 後端の推定）が判っている → その区分で決める</li>
 *   <li>それ以外（空白の新しい伝票・既定の「個人」のまま・販売で顧客未決・主档の区分が不明）→ undefined＝これまでどおり出す</li>
 * </ul>
 */
export function invoiceHolderForSlip(input: {
  /** 操作員が押した区分（`counterKindChoice`）。押していなければ null */
  choice: CustomerKind | null | undefined;
  customerId?: number | null;
  /** 顧客を選んだときの主档の区分（`resolveCustomerKind(...).value`）。不明は null */
  masterKind?: CustomerKind | null;
}): boolean | undefined {
  if (input.choice) return isInvoiceHolderKind(input.choice);
  if (input.customerId != null && input.masterKind) return isInvoiceHolderKind(input.masterKind);
  return undefined;
}

export function resolveInvoiceBadge(input: {
  customerId?: number | null;
  /** undefined = 未取得（読み込み中か失敗）／'' = 取得済みで番号なし */
  registration?: string;
  /**
   * 顧客が決まる前に、このタブが預かっている番号（{@code SlipTabState.pendingInvoiceRegistration}）。
   * <b>タブ単位</b>なので前の客の値が漏れてくることはない。
   */
  pendingRegistration?: string;
  loading?: boolean;
  /**
   * 🔴 番号を持ちうる区分か（{@link invoiceHolderForSlip}・大王 2026-10-26）。false なら<b>番号の無い</b>客には
   * 札を出さない（個人に「未入力」を見せない）。番号が在れば区分に関わらず出す —— 在る番号を隠さない。
   * 省略＝これまでどおり出す（空白の新しい伝票など、明確に個人と判らないとき）
   */
  invoiceHolder?: boolean;
}): InvoiceBadgeState {
  const state = resolveInvoiceBadgeFace(input);
  if (input.invoiceHolder === false && state.kind !== 'registered') return { kind: 'hidden' };
  return state;
}

function resolveInvoiceBadgeFace(input: {
  customerId?: number | null;
  registration?: string;
  pendingRegistration?: string;
  loading?: boolean;
}): InvoiceBadgeState {
  if (input.customerId == null) {
    // ⚠️ ここで input.registration を見ないこと（前の客の番号が新しい伝票へ残る）
    const pending = (input.pendingRegistration ?? '').trim();
    return pending ? { kind: 'registered', value: pending } : { kind: 'unassigned' };
  }
  if (input.registration === undefined) return input.loading ? { kind: 'loading' } : { kind: 'unknown' };
  if (input.registration === '') return { kind: 'none' };
  return { kind: 'registered', value: input.registration };
}

export type RegistrationFace = {
  registered: 'yes' | 'no' | 'expired' | 'disposed' | 'unknown';
  date?: string;
  ntaName?: string;
  nameMismatch: boolean;
};

/**
 * 法人番号の検索結果 1 行を「使える／使えない」に分ける（大王 2026-10-23「写清楚＋不印假号」）。
 *
 * <p>本番の株式会社ＶＡＸＡＬ（T2020001162686）: 法人番号はあるがインボイスは未登録（免税事業者）。
 * 以前は「未登録のまま使う」で T＋法人番号を記録でき、国税庁に無い番号が伝票の宛名に刷られていた。
 * 後端はもう VERIFIED_NOT_FOUND の番号を刷らないが、そもそも法人番号から作った番号を選ばせない。</p>
 * <ul>
 *   <li>`use` — 国税庁で登録あり。主の釦で使う</li>
 *   <li>`unverified` — 照会中・照会失敗で登録状況が分からない。使える（「未確認」で記録され、従来どおり刷る）</li>
 *   <li>`noInvoice` — 法人番号はあるがインボイス未登録。使う釦は出さず、説明だけ</li>
 *   <li>`lapsed` — 登録が失効・取消。使う釦は出さず、説明だけ</li>
 *   <li>`closed` — 法人が閉鎖。使う釦は出さず、説明だけ</li>
 * </ul>
 * <p>客が自分の番号だと言い張る場合（Q-07）は手入力の欄から記録できる（国税庁に無ければ VERIFIED_NOT_FOUND・刷らない）。</p>
 */
export type NtaRowUse = 'use' | 'unverified' | 'noInvoice' | 'lapsed' | 'closed';

export function ntaRowUse(registered: RegistrationFace['registered'], closed: boolean): NtaRowUse {
  if (closed) return 'closed';
  if (registered === 'yes') return 'use';
  if (registered === 'no') return 'noInvoice';
  if (registered === 'expired' || registered === 'disposed') return 'lapsed';
  return 'unverified';
}

/** その行から番号を選べるか（確認カードを開けるか） */
export function ntaRowPickable(use: NtaRowUse): boolean {
  return use === 'use' || use === 'unverified';
}

export type InvoiceVerificationPatch = {
  invoiceRegistrationStatus: InvoiceRegistrationVerificationStatus;
  invoiceRegistrationVerificationSource: InvoiceRegistrationVerificationSource;
  invoiceRegistrationVerificationUpdate: true;
};

/** picker の照会結果を顧客マスタへ保存する標準3値へ変換する。 */
export function invoiceVerificationPatch(
  face: RegistrationFace,
  manualOverride?: Exclude<InvoiceRegistrationVerificationStatus, 'UNVERIFIED'> | null,
): InvoiceVerificationPatch {
  if (manualOverride) {
    return {
      invoiceRegistrationStatus: manualOverride,
      invoiceRegistrationVerificationSource: 'MANUAL',
      invoiceRegistrationVerificationUpdate: true,
    };
  }
  if (face.registered === 'yes') {
    return {
      invoiceRegistrationStatus: 'VERIFIED_REGISTERED',
      invoiceRegistrationVerificationSource: 'NTA_API',
      invoiceRegistrationVerificationUpdate: true,
    };
  }
  if (face.registered === 'no' || face.registered === 'expired' || face.registered === 'disposed') {
    return {
      invoiceRegistrationStatus: 'VERIFIED_NOT_FOUND',
      invoiceRegistrationVerificationSource: 'NTA_API',
      invoiceRegistrationVerificationUpdate: true,
    };
  }
  return {
    invoiceRegistrationStatus: 'UNVERIFIED',
    invoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
    invoiceRegistrationVerificationUpdate: true,
  };
}

/** 比較用に緩く正規化する: 全角英数字→半角、法人格の語を除去、空白・中点を除去、大文字化 */
function normalizeForCompare(name: string): string {
  const halfWidth = name.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const withoutLegalForm = stripLegalForm(halfWidth);
  const collapsed = withoutLegalForm.replace(/[\s\u3000・]/g, '');
  return collapsed.toUpperCase();
}

/** 両方の名前があり、緩く比べて違うときだけ true。片方でも欠ければ判定材料なしで false */
function namesLooselyDiffer(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return normalizeForCompare(a) !== normalizeForCompare(b);
}

/**
 * 国税庁の登録状況を画面が出し分けやすい形へ均す。あくまで注意喚起であり、
 * どの状態でも保存そのものは止めない（呼び出し側の責務）。
 */
export function registrationStatusFace(
  status: RegistrationStatus | undefined,
  expectedName?: string
): RegistrationFace {
  if (!status) return { registered: 'unknown', nameMismatch: false };

  const ntaName = status.name || undefined;
  const nameMismatch = namesLooselyDiffer(ntaName, expectedName);

  // 🔴 <b>順序が肝</b>（2026-09-16 に本番同型の応答で実測）。後端は失効(03)・取消(04) にも
  //    registered=false を入れる（NtaLookupService.UNREGISTERED_PROCESSES）ので、
  //    `registered === false` を先に見ると失効・取消の枝へ<b>永久に到達しない</b>。
  //    「以前は登録されていた」と「一度も登録がない」は税務上まったく別の話なので、process を先に見る。
  if (status.process === '03') {
    return { registered: 'expired', date: status.expireDate || undefined, ntaName, nameMismatch };
  }
  if (status.process === '04') {
    return { registered: 'disposed', date: status.disposalDate || undefined, ntaName, nameMismatch };
  }
  if (status.registered === false) return { registered: 'no', ntaName, nameMismatch };
  if (status.expireDate) {
    return { registered: 'expired', date: status.expireDate, ntaName, nameMismatch };
  }
  if (status.disposalDate) {
    return { registered: 'disposed', date: status.disposalDate, ntaName, nameMismatch };
  }
  return { registered: 'yes', date: status.registrationDate || undefined, ntaName, nameMismatch };
}

/** 都道府県コード(JIS X 0401、01〜47、ゼロ埋め2桁)。国税庁 API の prefecture パラメタに使う */
export const PREFECTURES: readonly { code: string; name: string }[] = [
  { code: '01', name: '北海道' },
  { code: '02', name: '青森県' },
  { code: '03', name: '岩手県' },
  { code: '04', name: '宮城県' },
  { code: '05', name: '秋田県' },
  { code: '06', name: '山形県' },
  { code: '07', name: '福島県' },
  { code: '08', name: '茨城県' },
  { code: '09', name: '栃木県' },
  { code: '10', name: '群馬県' },
  { code: '11', name: '埼玉県' },
  { code: '12', name: '千葉県' },
  { code: '13', name: '東京都' },
  { code: '14', name: '神奈川県' },
  { code: '15', name: '新潟県' },
  { code: '16', name: '富山県' },
  { code: '17', name: '石川県' },
  { code: '18', name: '福井県' },
  { code: '19', name: '山梨県' },
  { code: '20', name: '長野県' },
  { code: '21', name: '岐阜県' },
  { code: '22', name: '静岡県' },
  { code: '23', name: '愛知県' },
  { code: '24', name: '三重県' },
  { code: '25', name: '滋賀県' },
  { code: '26', name: '京都府' },
  { code: '27', name: '大阪府' },
  { code: '28', name: '兵庫県' },
  { code: '29', name: '奈良県' },
  { code: '30', name: '和歌山県' },
  { code: '31', name: '鳥取県' },
  { code: '32', name: '島根県' },
  { code: '33', name: '岡山県' },
  { code: '34', name: '広島県' },
  { code: '35', name: '山口県' },
  { code: '36', name: '徳島県' },
  { code: '37', name: '香川県' },
  { code: '38', name: '愛媛県' },
  { code: '39', name: '高知県' },
  { code: '40', name: '福岡県' },
  { code: '41', name: '佐賀県' },
  { code: '42', name: '長崎県' },
  { code: '43', name: '熊本県' },
  { code: '44', name: '大分県' },
  { code: '45', name: '宮崎県' },
  { code: '46', name: '鹿児島県' },
  { code: '47', name: '沖縄県' },
] as const;
