import type { RegistrationStatus } from '../api/lookup';

/**
 * インボイス登録番号（"T"+13桁）の正規化・検証と、法人名検索の検索語づくり。<b>純関数のみ</b>。
 *
 * <p>frontend/src/utils/invoiceRegistration.ts の写し。実装は共有しない（2 つのアプリは別の速度で動く）が、
 * 正規表現は後端 {@code util/InvoiceRegistrationNormalizer.java} と 1 文字も違えてはならず、
 * docs/fixtures/invoice-registration-normalization.json（Java 実測の対照表）を frontend/ と一緒に読んで
 * 3 つの実装が黙って離れないようにしている。</p>
 */

/** 保存してよい形（"T" + 半角13桁）かどうかの唯一の判定式 */
export const INVOICE_REGISTRATION_RE = /^T\d{13}$/;

/** 除去する文字: 空白類（\s は Unicode 空白を含む）・全角空白・括弧類・半角/全角ハイフン・HYPHEN(U+2010) */
const STRIP_CHARS_RE = /[\s\u3000（）()「」[\]［］\-－‐]/g;

/** 名前に混ざった旧登録番号のかたまり（全角数字・13〜19桁の連なり。括弧の有無を問わない） */
const LEGACY_CHUNK_RE =
  /[（(「]?[\s\u3000]*[TtＴｔ]?[\s\u3000]*[0-9０-９][0-9０-９\s\u3000]{11,17}[0-9０-９][\s\u3000]*[）)」]?/;

/** 法人格の語 + 記号形。文字列の先頭・末尾からだけ剥がす */
const LEGAL_FORM_HEAD_RE =
  /^(?:特定非営利活動法人|一般社団法人|一般財団法人|公益社団法人|公益財団法人|NPO法人|医療法人|学校法人|社会福祉法人|宗教法人|株式会社|有限会社|合同会社|合資会社|合名会社|[（(](?:株|有|同|合|資|名|一社|一財|公社|公財)[）)]|㈱|㈲)/;
const LEGAL_FORM_TAIL_RE =
  /(?:特定非営利活動法人|一般社団法人|一般財団法人|公益社団法人|公益財団法人|NPO法人|医療法人|学校法人|社会福祉法人|宗教法人|株式会社|有限会社|合同会社|合資会社|合名会社|[（(](?:株|有|同|合|資|名|一社|一財|公社|公財)[）)]|㈱|㈲)$/;

/**
 * 表記ゆれを吸収するだけの純関数。例外を投げない。
 * 手順（Java と同順）: 全角 Ｔ/ｔ → T → 全角数字 → 半角 → toUpperCase → 記号除去 → 裸の13桁なら T を補う
 */
export function normalizeInvoiceRegistration(raw: string): string {
  let s = raw.replace(/Ｔ/g, 'T').replace(/ｔ/g, 'T');
  s = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  s = s.toUpperCase();
  s = s.replace(STRIP_CHARS_RE, '');
  if (/^\d{13}$/.test(s)) s = `T${s}`;
  return s;
}

/** 空は未入力扱いで null（エラーなし）。形が違えば 'invalid'（文言は画面が i18n で付ける） */
export function validateInvoiceRegistration(normalized: string): 'invalid' | null {
  if (normalized === '') return null;
  return INVOICE_REGISTRATION_RE.test(normalized) ? null : 'invalid';
}

/** 名前に混ざった旧登録番号のかたまりを外す。外した結果が空になるなら原文へ戻す */
export function stripLegacyInvoiceFromName(name: string): { cleaned: string; found: string | null } {
  const m = LEGACY_CHUNK_RE.exec(name);
  if (!m) return { cleaned: name, found: null };
  const removedRaw = m[0];
  const strippedCandidate = (name.slice(0, m.index) + name.slice(m.index + removedRaw.length)).replace(
    /^[\s\u3000]+|[\s\u3000]+$/g,
    '',
  );
  const normalized = normalizeInvoiceRegistration(removedRaw);
  const found = INVOICE_REGISTRATION_RE.test(normalized) ? normalized : null;
  return { cleaned: strippedCandidate === '' ? name : strippedCandidate, found };
}

/** 前後の法人格の語・記号形を剥がす（両側に付くデータへの防御として繰り返す） */
function stripLegalForm(s: string): string {
  let out = s;
  let prev: string;
  do {
    prev = out;
    out = out.replace(LEGAL_FORM_HEAD_RE, '').replace(LEGAL_FORM_TAIL_RE, '');
  } while (out !== prev && out.length > 0);
  return out;
}

/** Excel から貼った 1 行 → 国税庁の法人名検索に投げる語。空になるなら原文を返す（空検索を投げない） */
export function corporationSearchQuery(customerName: string): string {
  const { cleaned } = stripLegacyInvoiceFromName(customerName);
  const withoutLegalForm = stripLegalForm(cleaned).trim();
  return withoutLegalForm === '' ? customerName : withoutLegalForm;
}

/**
 * 検索できる名前か。法人格だけ（「株式会社」「（株）」）や空行は国税庁へ投げると 400 になるので、
 * 出網する前にここで止める（一括では「しらべられません」の行になる）。
 */
export function isSearchableName(raw: string): boolean {
  const { cleaned } = stripLegacyInvoiceFromName(raw.trim());
  return stripLegalForm(cleaned).trim() !== '';
}

export type RegistrationFace = {
  registered: 'yes' | 'no' | 'expired' | 'disposed' | 'unknown';
  date?: string;
  ntaName?: string;
  /** 国税庁の登記名と、こちらが期待した名前が緩く比べて違う（別会社の番号を写した疑い） */
  nameMismatch: boolean;
};

/** 比較用に緩く正規化する: 全角英数字→半角、法人格の語を除去、空白・中点を除去、大文字化 */
function normalizeForCompare(name: string): string {
  const halfWidth = name.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  return stripLegalForm(halfWidth).replace(/[\s\u3000・]/g, '').toUpperCase();
}

function namesLooselyDiffer(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return normalizeForCompare(a) !== normalizeForCompare(b);
}

/** 国税庁の登録状況を画面が出し分けやすい形へ均す */
export function registrationStatusFace(status: RegistrationStatus | undefined, expectedName?: string): RegistrationFace {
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
