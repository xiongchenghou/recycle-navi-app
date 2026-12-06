/**
 * 開単の「個人／法人／その他」（大王 2026-10-14 草稿批准・裁定 Q1〜Q4 は docs/RULINGS.md）。
 *
 * <p>🔴 <b>ここでも推定しない。</b>名前の判定は後端 `CustomerCategoryResolver` 1 か所（新しいお客様は
 * `GET /customers/category-guess`、主档のある客は証件状態の `customerCategory`）。ここは<b>合成と門</b>だけ。</p>
 *
 * <h2>既定（各場合）</h2>
 * <ul>
 *   <li>操作員が選んだ → それ（顧客か reset が変われば無効）</li>
 *   <li>主档のある客 → 人の設定 ?? 後端の推定（`resolveCustomerKind`）。まだ読めていなければ null</li>
 *   <li>新しいお客様で名前に法人格 → 法人（後端の判定）</li>
 *   <li>それ以外の新しいお客様（車号だけ・名前が個人名・判定の取得失敗） → 個人</li>
 * </ul>
 */
import { resolveCustomerKind, type CustomerKind } from './customerKind';

type ChoiceTab = {
  customerId?: number | null;
  counterResetAt?: number;
  customerKindChoice?: { kind: CustomerKind; customerId: number | null; resetAt?: number };
} | null | undefined;

/** 今の顧客・今の reset のまま選ばれた区分だけを返す。別の客の選択は持ち越さない */
export function counterKindChoice(tab: ChoiceTab): CustomerKind | null {
  const choice = tab?.customerKindChoice;
  if (!choice || !tab) return null;
  return choice.customerId === (tab.customerId ?? null) && choice.resetAt === tab.counterResetAt ? choice.kind : null;
}

export interface CounterKindInput {
  choice: CustomerKind | null;
  customerId: number | null | undefined;
  /** 主档の人の設定（`customers.customer_kind`） */
  stored?: string | null;
  /** 後端の推定（証件状態の `customerCategory`） */
  inferred?: string | null;
  /** 名前だけの後端判定。未取得・失敗は undefined */
  nameGuess?: CustomerKind;
}

/** 実際に使う区分。主档のある客で状態がまだ読めていないときだけ null（送る直前に読み直す） */
export function counterCustomerKind(input: CounterKindInput): CustomerKind | null {
  if (input.choice) return input.choice;
  if (input.customerId != null) return resolveCustomerKind({ stored: input.stored, inferred: input.inferred }).value;
  return input.nameGuess === 'CORPORATE' ? 'CORPORATE' : 'INDIVIDUAL';
}

export type CounterKindHint = 'corporateNeedsName' | 'corporateNoMark' | 'maybeCorporate';

/**
 * 会社らしい語（大王 2026-10-18 問答卡「两版合起来」）。名前のどこかに在れば「法人ですか？」と<b>聞くだけ</b>
 * （区分は変えない・止めない）。足すときはここと試験の 1 か所ずつ。法人格の判定（株式会社など）は後端のまま。
 */
export const COMPANY_LIKE_WORDS: readonly string[] = [
  '商事', '商店', '商会', '工業', '工業所', '興業', '産業', '物産', '運送', '運輸',
  '建設', '工務店', '設備', '電気', '鉄工', '金属', '製作所', '産商', 'リサイクル', '組',
];

export function looksLikeCompany(name: string | null | undefined): boolean {
  const n = name?.trim();
  return !!n && COMPANY_LIKE_WORDS.some(w => n.includes(w));
}

/** 「法人ですか？」を出すかの文脈。送る直前の門（`readCounterCustomer`）は渡さない＝今までどおり */
export interface CounterKindContext {
  choice: CustomerKind | null;
  customerId: number | null | undefined;
}

/**
 * OCR へ渡せるか（裁定 Q1=a）。法人で顧客名が空 → 渡せない（赤）。名前に法人格が無い → 黄色の注意だけで渡せる。
 * 名前の判定が取れない（失敗・未取得）ときは注意を出さない —— 「宁可错了也不能挡营业」。
 * 文脈を渡すと、法人格の無い会社らしい名前の新しいお客様に「法人ですか？」（黄色・止めない）を足す（大王 2026-10-18）。
 */
export function counterKindGate(kind: CustomerKind | null, customerName: string | null | undefined,
  nameGuess?: CustomerKind, context?: CounterKindContext): { blocked: boolean; hint: CounterKindHint | null } {
  if (kind !== 'CORPORATE') return { blocked: false, hint: maybeCorporate(customerName, nameGuess, context) ? 'maybeCorporate' : null };
  if (!customerName?.trim()) return { blocked: true, hint: 'corporateNeedsName' };
  if (nameGuess && nameGuess !== 'CORPORATE') return { blocked: false, hint: 'corporateNoMark' };
  return { blocked: false, hint: null };
}

/** 新しいお客様・区分を手で選んでいない・名前に法人格が無い（後端の判定が取れている）・会社らしい語がある */
function maybeCorporate(customerName: string | null | undefined, nameGuess: CustomerKind | undefined,
  context: CounterKindContext | undefined): boolean {
  if (!context || context.choice || context.customerId != null) return false;
  if (!nameGuess || nameGuess === 'CORPORATE') return false;
  return looksLikeCompany(customerName);
}
