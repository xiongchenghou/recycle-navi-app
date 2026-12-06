/**
 * 🔴 OCR の「会社名の確認」（大王 2026-10-18 問答卡・草稿 v2 https://claude.ai/artifact/6VzvtQxvLgrxkwPmjZk9E3 ・10-19「照 v2 做」）。
 *
 * <p>法人の受付では、客は個人の確認（法定の時刻を刻む頁）より先に、係員が入れた会社名を確かめる。
 * 法人快速（CORPORATE_QUICK）・司機の直接署名も同じ（大王 ②「不管新老都先出」）。09-29 #444 の「客に核对させない」を覆す。</p>
 *
 * <p>状態は受付の表示（{@code display_json.companyCheck}）にサーバだけが書く。ここは「いまどの面を出すか」と、
 * 画面の小さな計算（法人格の付け替え・直した字の印・字の大きさ）だけを持つ —— 判断を JSX に置かない（frontend 規則）。</p>
 */
import type { CounterStep } from '../api/counter';

export type CompanyGateFace = 'confirm' | 'again' | 'waiting';

export interface CompanyGate {
  face: CompanyGateFace;
  name: string;
  phone?: string;
  /** 係員が「違います」に応じた後の ①′（「係員が直しました」を出す） */
  staffFixed: boolean;
}

export interface CompanyGateInput {
  displayJson?: string | null;
  quick: boolean;
  step: CounterStep | null | undefined;
  /** この受付ではもう個人の確認頁へ入った（会社が後から挂かった便で客を引き戻さない） */
  pastConfirm: boolean;
  /** 署名が生きている（署名の後は会社名を問い直さない） */
  signed: boolean;
  /** 「はい、次へ」を押した直後、poll が CONFIRMED を運んでくる前の隙間を埋める（受付 id:会社 id） */
  confirmedLocally?: string | null;
  sessionId?: string | null;
}

interface DisplayShape {
  mode?: unknown; partyKind?: unknown; pcCustomerId?: unknown; driverDirectSign?: unknown;
  company?: { name?: unknown; phone?: unknown } | null;
  companyCheck?: { state?: unknown; companyId?: unknown; staffFixed?: unknown } | null;
}

function parse(json?: string | null): DisplayShape {
  try { const v = JSON.parse(json ?? '{}'); return v && typeof v === 'object' ? v as DisplayShape : {}; } catch { return {}; }
}

/** 法人の会社 id。快速署名は表示に id が無い（サーバが受付の顧客で決める）ので 0 を「快速」の印にする */
function companyKey(d: DisplayShape, quick: boolean): number | null {
  if (quick) return 0;
  if (d.partyKind !== 'CORPORATE') return null;
  const id = d.pcCustomerId;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** いま会社名の面を出すなら、その面。出さないなら null（＝今までの流れ） */
export function counterCompanyGate(i: CompanyGateInput): CompanyGate | null {
  const d = parse(i.displayJson);
  if (d.mode === 'SALE' || i.signed || i.pastConfirm) return null;
  const key = companyKey(d, i.quick);
  if (key == null) return null;
  const name = typeof d.company?.name === 'string' ? d.company.name.trim() : '';
  if (!name) return null;
  const direct = Boolean(d.driverDirectSign);
  const stepOk = i.step === 'IDENTITY' || i.step === 'PROFILE' || (i.step === 'SIGNATURE' && (i.quick || direct));
  if (!stepOk) return null;
  const phone = typeof d.company?.phone === 'string' && d.company.phone.trim() ? d.company.phone.trim() : undefined;
  const check = d.companyCheck;
  const sameCompany = check != null && (i.quick || check.companyId === key);
  const state = sameCompany ? check?.state : undefined;
  if (state === 'CONFIRMED') return null;
  if (state !== 'DISPUTED' && i.confirmedLocally != null && i.confirmedLocally === `${i.sessionId}:${key}`) return null;
  if (state === 'DISPUTED') return { face: 'waiting', name, phone, staffFixed: false };
  if (state === 'PENDING') return { face: 'again', name, phone, staffFixed: check?.staffFixed === true };
  return { face: 'confirm', name, phone, staffFixed: false };
}

/** 「はい、次へ」の直後に覚える鍵（{@link CompanyGateInput.confirmedLocally}） */
export function companyConfirmKey(sessionId: string, displayJson: string | null | undefined, quick: boolean): string | null {
  const key = companyKey(parse(displayJson), quick);
  return key == null ? null : `${sessionId}:${key}`;
}

/** 法人格の一键（草稿 v2 の順）。合資会社は名前に在れば外すが、釦には出さない */
export const CORPORATE_FORMS = ['株式会社', '有限会社', '合同会社', '一般社団法人'] as const;
const ALL_FORMS = [...CORPORATE_FORMS, '合資会社', '合名会社', '一般財団法人'];
const ABBREVIATIONS = /\(株\)|（株）|㈱|\(有\)|（有）|㈲|\(同\)|（同）/g;

/** いま名前に付いている法人格（略称は正式な書き方へ読み替える）。無ければ null */
export function corporateFormOf(name: string): { form: string; position: 'front' | 'back' } | null {
  const t = name.trim();
  // 略称（半角・全角の括弧・合字）は正式な書き方へ読み替える
  const abbr: ReadonlyArray<readonly [RegExp, string]> = [[/[(（]株[)）]|㈱/, '株式会社'], [/[(（]有[)）]|㈲/, '有限会社'], [/[(（]同[)）]/, '合同会社']];
  for (const [re, form] of abbr) {
    const m = re.exec(t);
    if (!m) continue;
    if (m.index === 0) return { form, position: 'front' };
    if (m.index + m[0].length === t.length) return { form, position: 'back' };
  }
  for (const form of ALL_FORMS) {
    if (t.startsWith(form)) return { form, position: 'front' };
    if (t.endsWith(form)) return { form, position: 'back' };
  }
  return null;
}

/**
 * 法人格の釦・前後の切替: 名前に在る法人格（略称を含む）を全部外してから、選んだ物を前／後ろへ付け直す。
 * 「株式会社株式会社」にならない。法人格の無い名前にはそのまま付ける。
 */
export function applyCorporateForm(name: string, form: string, position: 'front' | 'back'): string {
  let base = name.replace(ABBREVIATIONS, '');
  for (const f of ALL_FORMS) base = base.split(f).join('');
  base = base.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
  return position === 'front' ? `${form}${base}` : `${base}${form}`;
}

/** 直す前／直した後の対照: 頭と尻の同じ字を除いた真ん中を印にする（前株↔後株は全体が印になる） */
export function companyNameDiff(before: string, after: string): { before: [string, string, string]; after: [string, string, string] } {
  const a = Array.from(before), b = Array.from(after);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const cut = (x: string[]): [string, string, string] => [x.slice(0, i).join(''), x.slice(i, x.length - j).join(''), x.slice(x.length - j).join('')];
  return { before: cut(a), after: cut(b) };
}

/** 会社名の字の大きさ（草稿 v2）: 10 字まで 76px・16 字まで 60px・それより長ければ 46px（2 行まで） */
export function companyNameFontPx(name: string): number {
  const n = Array.from(name.trim()).length;
  return n <= 10 ? 76 : n <= 16 ? 60 : 46;
}

/** 確認頁の細い 1 行に「✓ 確認済み」を出すか: 今の会社について客が「はい」か「直す」を済ませた */
export function counterCompanyConfirmed(displayJson: string | null | undefined, pcCompanyId: number | null | undefined,
  confirmedLocally: string | null | undefined, sessionId: string): boolean {
  if (pcCompanyId == null) return false;
  const d = parse(displayJson);
  if (d.companyCheck?.state === 'CONFIRMED' && d.companyCheck.companyId === pcCompanyId) return true;
  return confirmedLocally != null && confirmedLocally === `${sessionId}:${pcCompanyId}`;
}
