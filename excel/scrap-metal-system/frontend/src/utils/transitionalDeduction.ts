import { calcTax, roundDownToFive } from './calculation';

/**
 * 情報未提供の差し引き（扣税）を<b>画面の側で</b>出す。
 *
 * <h2>後端が正本。ここは「押す前に幾らになるか」を見せるためだけ</h2>
 * <p>保存すると後端（{@code util/TransitionalDeduction} /{@code DeductionGate} /
 * {@code SlipDeductionDecision}）が同じ式で計算し直し、その結果が伝票に焼かれる。
 * ここが食い違ったら<b>後端が正しい</b> —— だが食い違うこと自体が事故（客に言った額と
 * 渡す額が変わる）なので、式は 1 対 1 に写してあり、両端に同じ境目のテストを置いてある。</p>
 *
 * <h2>🔴 機械は決めない（裁定 44-2 / 46-2）</h2>
 * <p>差し引きは<b>交渉の材料</b>。条件が揃っていても、操作員が押すまで 1 円も動かない。</p>
 */

// ===== 誰に「引くか」の釦を出すか（後端 DeductionGate と同値） =====

/** 判定に要るものだけ。顧客の実体を持ち込まない（伝票の控えからも同じ関数で判定できるように） */
export interface DeductionParty {
  salesPartner?: boolean | null;
  invoiceRegistration?: string | null;
  name?: string | null;
  address?: string | null;
}

export type DeductionReason =
  /** 差し引きの対象（氏名・住所のどちらかが欠けている） */
  | 'INFORMATION_MISSING'
  /** こちらが売る相手（仕入ですらない） */
  | 'SALES_PARTNER'
  /** 登録番号を持っている（適格請求書が出る） */
  | 'HAS_INVOICE_REGISTRATION'
  /** 氏名も住所も揃っている */
  | 'INFORMATION_PROVIDED';

function notBlank(v?: string | null): boolean {
  return typeof v === 'string' && v.trim() !== '';
}

/**
 * 「姓だけ」ではないか。<b>区切りの空白を含む、または 4 文字以上</b>。
 *
 * <p>後端 {@code DeductionGate.hasFullName} と同じ式。本番 9,017 人のうち 7,125 人（80%）が
 * 「田中」「小林」の類で、帳簿要件の「氏名」として成り立たない。</p>
 *
 * <p>⚠️ 「マリア」は 3 文字なので姓だけ扱いになるが、<b>そちら側へ倒してある</b> ——
 * 足りない人を見逃すより一度余計に確かめるほうが害が小さい（操作員は押さなければよい）。</p>
 */
export function hasFullName(name?: string | null): boolean {
  if (!notBlank(name)) return false;
  const trimmed = (name as string).trim();
  return trimmed.includes(' ') || trimmed.includes('　') || trimmed.length >= 4;
}

/** 出す / 出さないの理由。上から順に見る（買家が最優先＝仕入ですらない）。 */
export function deductionReason(party?: DeductionParty | null): DeductionReason {
  if (!party) return 'INFORMATION_PROVIDED';
  if (party.salesPartner === true) return 'SALES_PARTNER';
  if (notBlank(party.invoiceRegistration)) return 'HAS_INVOICE_REGISTRATION';
  if (!hasFullName(party.name) || !notBlank(party.address)) return 'INFORMATION_MISSING';
  return 'INFORMATION_PROVIDED';
}

/** 差し引きの小札を画面に出すか（裁定 48-2: 申告が済んだ客にはこの一画そのものを見せない）。 */
export function deductionApplies(party?: DeductionParty | null): boolean {
  return deductionReason(party) === 'INFORMATION_MISSING';
}

// ===== 幾ら引くか（後端 TransitionalDeduction と同値） =====

/** 控除割合の段。{@code until} はその割合が<b>適用される最後の日</b>（YYYY-MM-DD・JST）。 */
export interface DeductionTier {
  until: string;
  ratePercent: number;
}

/**
 * 🔴 <b>令和8年度税制改正「後」の 5 段</b>。改正前は 80 → 50 → 0 の 3 段だった。
 * <b>3 段の表を見たら、それは古い。</b>学習データが改正前で止まっている相手（人・模型とも）は
 * ここを「直して」くるので、変えるときは必ず一次情報に当たること。
 */
export const DEDUCTION_TIERS: readonly DeductionTier[] = [
  { until: '2026-09-30', ratePercent: 80 },
  { until: '2028-09-30', ratePercent: 70 },
  { until: '2030-09-30', ratePercent: 50 },
  { until: '2031-09-30', ratePercent: 30 },
];

/** 表のどの段にも入らない日（2031-10-01 以降）＝ 控除できない。 */
export const RATE_AFTER_LAST_TIER = 0;

/** JST の今日（YYYY-MM-DD）。新規伝票の取引日は後端が今日を入れるので、画面も JST で見る。 */
export function jstToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

/** 'YYYY-MM-DD...' の頭 10 文字だけ見る（後端は 'YYYY-MM-DD HH:mm:ss' を返す）。 */
function dayOf(transactionDate: string): string {
  return transactionDate.slice(0, 10);
}

/**
 * 取引日に当たる控除割合（%）。
 *
 * <p>🔴 <b>開票した日ではなく伝票の取引日で引く</b>（裁定 65-3）。作廃して起こし直しても
 * 元の取引日の割合を使う —— 荷を受けて金を払ったのがその日だからで、月をまたいだ訂正で
 * 金額が動かないための規則でもある。</p>
 */
export function deductionRatePercent(transactionDate: string): number {
  const day = dayOf(transactionDate);
  for (const tier of DEDUCTION_TIERS) {
    // 期限「当日」はその段に入る（裁定 4-4a の「〜2026-09-30 80%」）
    if (day <= tier.until) return tier.ratePercent;
  }
  return RATE_AFTER_LAST_TIER;
}

export interface DeductionAmounts {
  /** 控除割合（%）。取引日から引いたもの */
  ratePercent: number;
  /** 控除できない割合（%）＝ 100 − ratePercent。紙の「消費税 13,171 の 20%」の 20（裁定 64-0） */
  shortfallPercent: number;
  /** 差し引く額（円）。0 以上 */
  deduction: number;
  /** 差し引いた後の税込合計。<b>必ず 5 円の倍数</b> */
  totalAfter: number;
  /** その合計から逆算した内消費税 */
  taxAfter: number;
}

/**
 * 差し引く額を出す。
 *
 * <p>🔴 <b>素朴な引き算ではない</b>（裁定 36-4）。仕入は内税 10% 固定なので、引いたぶん
 * 消費税も減る。「会社の負担がちょうど 0 になる額」を方程式で解く必要があり、
 * 素朴に「税 × 不足割合」を引くと 1 枚あたり数十円ずれる（¥147,515・80% で 47 円）。</p>
 */
export function computeTransitionalDeduction(
  totalIncludingTax: number,
  transactionDate: string,
): DeductionAmounts {
  const rate = deductionRatePercent(transactionDate);
  const total = Number.isFinite(totalIncludingTax) ? totalIncludingTax : 0;

  // 値引き行だらけで合計が 0 以下の伝票では何もしない。控除できない税も無いので引く理由が
  // 無く、負の額を「引く」と客の受取が増えてしまう
  if (total <= 0 || rate >= 100) {
    return {
      ratePercent: rate, shortfallPercent: 100 - rate, deduction: 0,
      totalAfter: roundDownToFive(total), taxAfter: calcTax(total),
    };
  }
  const exactAfter = (total * 1100) / (1200 - rate);
  const after = roundDownToFive(exactAfter);
  return {
    ratePercent: rate, shortfallPercent: 100 - rate,
    deduction: total - after, totalAfter: after, taxAfter: calcTax(after),
  };
}

// ===== 帳簿に何と書くか（後端 SlipDeductionDecision と同値） =====

/** 情報提供状況（DB の {@code slips.info_provision_status} と同じ語彙）。 */
export const INFO_PROVIDED = 'PROVIDED';
export const INFO_NOT_PROVIDED = 'NOT_PROVIDED';
export const INFO_NOT_APPLICABLE = 'NOT_APPLICABLE';
export const INFO_EXCEL = 'EXCEL';

/**
 * 未提供の理由。🔴 <b>客の側と当店の都合を混ぜない</b>（裁定 44-3）。
 * 当店都合は既定で差し引かない＝会社が負担する。その件数と金額を単独で数えられることが、
 * 「iPad をもう 1 台買うか」の判断材料になる。
 */
export const CUSTOMER_SIDE_REASONS = [
  'CUSTOMER_REFUSED', 'NO_ID_ON_HAND', 'CANNOT_WRITE', 'CUSTOMER_OTHER',
] as const;
export const SHOP_SIDE_REASONS = ['SHOP_BUSY', 'SYSTEM_DOWN', 'SHOP_OTHER'] as const;

export type NotProvidedReason =
  | (typeof CUSTOMER_SIDE_REASONS)[number]
  | (typeof SHOP_SIDE_REASONS)[number];

/** 当店の都合か。選ばれた瞬間、差し引きの既定は「引かない」へ倒れる（裁定 44-3）。 */
export function isShopSideReason(reason?: string | null): boolean {
  return (SHOP_SIDE_REASONS as readonly string[]).includes(reason ?? '');
}

export interface DeductionDecision {
  infoStatus: string;
  /** 経過措置の控除割合（%）。引いたときだけ入る */
  ratePercent: number | null;
  shortfallPercent: number | null;
  /** 差し引いた額（円）。引かなかったときは 0 */
  deduction: number;
  /** 画面に出す税込合計 ＝ <b>引いた後＝実際に渡す額</b> */
  totalAmount: number;
  /** その合計から逆算した消費税 */
  taxAmount: number;
}

export interface DeductionDecisionInput {
  slipType?: string | null;
  party?: DeductionParty | null;
  /** 伝票の取引日（JST・YYYY-MM-DD）。新規は {@link jstToday} */
  transactionDate: string;
  /** 差し引く前の税込合計 */
  totalIncludingTax: number;
  /** その時点の消費税（引かないときはそのまま返す） */
  taxAmount: number;
  /** 操作員が「引く」を押したか。🔴 押していなければ引かない */
  operatorApplied: boolean;
}

/** 1 枚の伝票について「差し引くか・幾ら引くか・帳簿に何と書くか」を決める。 */
export function decideSlipDeduction(input: DeductionDecisionInput): DeductionDecision {
  const total = Number.isFinite(input.totalIncludingTax) ? input.totalIncludingTax : 0;
  const tax = Number.isFinite(input.taxAmount) ? input.taxAmount : 0;
  const untouched = {
    ratePercent: null, shortfallPercent: null, deduction: 0, totalAmount: total, taxAmount: tax,
  };

  // 売りは対象外。仕入税額控除の話なので、売る側の伝票には掛からない
  if (input.slipType === 'SALE') return { infoStatus: INFO_NOT_APPLICABLE, ...untouched };

  switch (deductionReason(input.party)) {
    case 'SALES_PARTNER':
    case 'HAS_INVOICE_REGISTRATION':
      return { infoStatus: INFO_NOT_APPLICABLE, ...untouched };
    case 'INFORMATION_PROVIDED':
      return { infoStatus: INFO_PROVIDED, ...untouched };
    default:
      break;
  }

  // ここから先は「引ける」状態。🔴 それでも押されていなければ引かない
  if (!input.operatorApplied) return { infoStatus: INFO_NOT_PROVIDED, ...untouched };

  const r = computeTransitionalDeduction(total, input.transactionDate);
  if (r.deduction === 0) {
    // 合計が 0 以下などで引く額が出なかった。状況は「未提供」のまま残す
    return { infoStatus: INFO_NOT_PROVIDED, ...untouched };
  }
  return {
    infoStatus: INFO_NOT_PROVIDED,
    ratePercent: r.ratePercent,
    shortfallPercent: r.shortfallPercent,
    deduction: r.deduction,
    totalAmount: r.totalAfter,
    taxAmount: r.taxAfter,
  };
}

// ===== 画面に小札を出すか（判断を JSX へ書かない） =====

export interface DeductionFaceInput {
  slipType?: string | null;
  customerName?: string | null;
  customerIsSalesPartner?: boolean | null;
  /** undefined = 未取得。取れるまで小札を出さない（「なし」と決めつけない） */
  customerInvoiceRegistration?: string | null;
  customerAddress?: string | null;
  applyTransitionalDeduction?: boolean;
  deductionAmount?: number;
  deductionRate?: number | null;
  deductionLockedAt?: string | null;
  /** 作廃など、これから何もしない状態では出さない */
  visualState?: string | null;
}

export interface DeductionFace {
  /** available = まだ引いていない / applied = 引いた / locked = 印刷済みで固まっている */
  tone: 'available' | 'applied' | 'locked';
  /** 表示する額（円）。available のときは「引ける額」 */
  cut: number;
  rate: number | null;
}

/**
 * 小札を出すか、どの顔で出すか。
 *
 * <p>🔴 <b>申告が済んだ客にはこの一画そのものを出さない</b>（裁定 48-2）。買家・登録番号持ちも同じ。</p>
 *
 * <p>⚠️ <b>登録番号が「未取得」の間は出さない</b>。顧客を選んだ直後は番号をまだ引けていない
 * ので、そこで出すと「番号を持っている客」に一瞬だけ小札が閃き、押せてしまう。
 * 身分証の徽章が同じ形で事故ったので同じ作法に揃える（`utils/idDocument.ts`）。</p>
 */
export function slipDeductionFace(
  tab: DeductionFaceInput,
  totalBeforeDeduction: number,
  transactionDate?: string,
): DeductionFace | null {
  if (tab.visualState === 'void') return null;
  if (tab.slipType === 'SALE') return null;

  if (tab.deductionLockedAt) {
    const cut = tab.deductionAmount ?? 0;
    // 固まっていても、引かなかった伝票には見せる物が無い
    return cut > 0 ? { tone: 'locked', cut, rate: tab.deductionRate ?? null } : null;
  }

  // 未取得の間は黙っている（前の客の番号でも、空でもなく「まだ知らない」）
  if (tab.customerInvoiceRegistration === undefined) return null;

  if (!deductionApplies({
    salesPartner: tab.customerIsSalesPartner,
    invoiceRegistration: tab.customerInvoiceRegistration,
    name: tab.customerName,
    address: tab.customerAddress,
  })) return null;

  if (tab.applyTransitionalDeduction === true && (tab.deductionAmount ?? 0) > 0) {
    return { tone: 'applied', cut: tab.deductionAmount ?? 0, rate: tab.deductionRate ?? null };
  }
  // まだ押していない。「押したら幾らになるか」を出す（裁定 44-2: 機械は決めないが、額は見せる）
  const r = computeTransitionalDeduction(totalBeforeDeduction, transactionDate ?? jstToday());
  if (r.deduction <= 0) return null;
  return { tone: 'available', cut: r.deduction, rate: r.ratePercent };
}

/**
 * 保存レスポンスから画面へ写す差し引きの控え（扣税）。
 *
 * <p>⚠️ <b>1 か所にまとめてあるのは、保存の経路が 4 本あるから</b>
 *（SlipForm の新規・更新、NewSlip の「保存して閉じる」の新規・更新）。
 * 展開先で並べると、欄が増えた日に 3 本だけ直る。</p>
 */
export function savedDeductionSnapshot(slip: {
  infoProvisionStatus?: string | null;
  notProvidedReason?: string | null;
  notProvidedNote?: string | null;
  transitionalRate?: number | null;
  deductionAmount?: number | null;
  deductionLockedAt?: string | null;
  transactionDate?: string | null;
} | null | undefined) {
  return {
    infoProvisionStatus: slip?.infoProvisionStatus ?? null,
    notProvidedReason: slip?.notProvidedReason ?? null,
    notProvidedNote: slip?.notProvidedNote ?? null,
    transitionalRate: slip?.transitionalRate ?? null,
    deductionAmount: slip?.deductionAmount ?? 0,
    deductionLockedAt: slip?.deductionLockedAt ?? null,
    transactionDate: slip?.transactionDate ?? null,
  };
}
