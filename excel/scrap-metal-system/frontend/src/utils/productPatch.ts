import type { Product, SlipFormItem } from '../types';
import { priceTaxMode } from './salePriceTax';
import type { TranslateParams, TranslationKey } from '../i18n';
import { isManualAmountItem } from './slipItemManual';
import { isSaleSlipType } from './slipActionOptions';

/**
 * 品目マスタを明細行へ当てるときの patch（SlipForm / 商品選択 / 完全一致引当の唯一の出どころ）。
 *
 * <p><b>調整行（金額のみの行）には単価・ダスト率を当てない。</b>
 * 当てると行が署名（重量群・単価がすべて0）を失い、store の再計算枝が
 * 金額を無警告で消す（「運賃 -3,000」の額が品名を選んだ瞬間に消える経路）。</p>
 *
 * <p><b>販売伝票には買入単価を当てない（2026-09-01 大王裁定「卖货的价格应该分开」）。</b>
 * 実測（L-02）で売り伝票に買入 ¥43 が自動で入り、直し忘れれば買値のまま売る形だった。
 * 前回売値（過去の SALE 明細の最新単価・税抜）があればそれを、無ければ空欄にして
 * 手動入力を強制する。</p>
 *
 * <p><b>販売伝票にはダスト率も固定控除 kg も当てない（大王 2026-10-24「卖铁的时候，不需要按购买的时候自动扣5%」）。</b>
 * 代わりに商品の「売りの控除 %」（V177）で {@link saleDeductionKg} を重量控除へ入れる。率が無い商品は控除なし＝実重量のまま。</p>
 *
 * <p><b>仕入の固定控除 kg（V129・大王 2026-09-29）</b>は行の「重量控除」へ初期値として当てる。
 * どちらも人が打った重量控除は上書きしない（{@link autoDeductionPatch}）。</p>
 */
export function buildProductPatchPure(
  product: Product,
  current: SlipFormItem | undefined,
  slipType: string | null | undefined,
  salePriceRefs: Map<string, number> | null,
): Partial<SlipFormItem> {
  const base: Partial<SlipFormItem> = {
    productId: product.id,
    productName: product.name,
    taxMaterialClassification: product.taxMaterialClassification ?? 'UNCLASSIFIED',
    taxMaterialClassificationSource: 'PRODUCT_DEFAULT',
    taxMaterialOriginalClassification: undefined,
    taxMaterialOverrideReason: undefined,
    taxMaterialOverriddenBy: undefined,
    taxMaterialOverriddenAt: undefined,
  };
  if (current && isManualAmountItem(current)) return base;
  if (isSaleSlipType(slipType)) {
    const ref = saleReferencePrice(product, salePriceRefs);
    const rate = (product.saleDeductionRate ?? 0) > 0 ? String(product.saleDeductionRate) : '';
    const weight = autoDeductionPatch(saleDeductionText(current?.grossWeight, current?.emptyWeight, rate), current);
    return { ...base, ...weight, saleDeductionRate: rate,
      unitPrice: priceTaxMode(current?.priceTaxMode) === 'EXCL' && ref != null ? String(ref.price) : '', dustRate: '' };
  }
  const dustRate = product.dustRate > 0 ? String(product.dustRate) : '';
  return { ...base, ...weightDeductionPatch(product, current), saleDeductionRate: '', unitPrice: String(product.unitPrice), dustRate };
}

/**
 * 明細を入れた後で取引区分を切り替えたとき、行の控除を切替先の口径へ当て直す patch（裁定 124）。
 * 商品選択は切替の前に済んでいるので、買取で入ったダスト率 5%・固定控除が販売の行に残り、重量と金額を少なく算出していた。
 *
 * <p>当て直すのは自動で入った値だけ。ダスト率はマスタと同じ値のときだけ外し、違う値は人が打ったものとして残す。
 * 重量控除は {@link autoDeductionPatch}（手で直した行は上書きしない）。単価は {@link switchUnitPrice}。</p>
 *
 * <p>保存済みの行（未印刷）は単価だけ換える（大王 2026-11-06 問答卡）。控除は当時の結果のまま、保存し直して初めて伝票に効く。
 * 印刷済みの伝票は切替の釦が押せないのでここへ来ない。</p>
 *
 * <p>調整行・マスタに無い品名は null＝触らない。</p>
 */
export function slipTypeSwitchItemPatch(
  item: SlipFormItem,
  product: Product | undefined,
  target: string,
  salePriceRefs: Map<string, number> | null = null,
): Partial<SlipFormItem> | null {
  if (!product || isManualAmountItem(item)) return null;
  const price = switchUnitPrice(item, product, target, salePriceRefs);
  if (item.itemId != null) return price.unitPrice === undefined ? null : price;
  const purchaseDust = product.dustRate > 0 ? String(product.dustRate) : '';
  if (isSaleSlipType(target)) {
    const rate = (product.saleDeductionRate ?? 0) > 0 ? String(product.saleDeductionRate) : '';
    return {
      ...autoDeductionPatch(saleDeductionText(item.grossWeight, item.emptyWeight, rate), item),
      ...price,
      saleDeductionRate: rate,
      dustRate: item.dustRate === purchaseDust ? '' : item.dustRate,
    };
  }
  return {
    ...weightDeductionPatch(product, item),
    ...price,
    saleDeductionRate: '',
    dustRate: item.dustRate === '' ? purchaseDust : item.dustRate,
  };
}

/**
 * 区分を切り替えたときの単価（大王 2026-11-06 問答卡「是买价就换售价」と続きの 3 問）。
 *
 * <p>販売へ: 主档の買値と同じ単価だけ換える。売値→前回売値の順（選品の {@link saleReferencePrice} と同じ）、どちらも無ければ空欄で人に入れてもらう。
 * 税込で打つ行へは税抜の値を入れず空欄（選品の {@link buildProductPatchPure} と同じ）。買値と違う値は手で打ったものとして残す。</p>
 *
 * <p>買取へ: 売値・前回売値・空欄の行は買値へ戻す。戻さないと押し間違えの往復で「売値を払う買取」か空欄が残り、
 * 切り替え前より悪くなる。これも違う値は残す。手で打った値が偶然同じなら見分けられない。</p>
 *
 * <p>保存済みの行は前回売値との一致を信じない: 販売で保存した手の値は、その伝票自身が前回売値になって必ず一致する（99 と打って保存→買値へ戻された）。
 * 切替で入れた値は {@link SlipFormItem#saleSwitchPrice} の印で見分ける。印の無い伝票を開き直した行は、一致しても手の値として残す。</p>
 *
 * <p>買値が 0 の主档は単価の手掛かりにならないので動かさない。</p>
 */
function switchUnitPrice(
  item: SlipFormItem,
  product: Product,
  target: string,
  salePriceRefs: Map<string, number> | null,
): Partial<Pick<SlipFormItem, 'unitPrice' | 'saleSwitchPrice'>> {
  if (!(product.unitPrice > 0)) return {};
  const now = parseFloat(item.unitPrice);
  if (isSaleSlipType(target)) {
    if (now !== product.unitPrice) return {};
    const sale = saleReferencePrice(product, salePriceRefs)?.price ?? 0;
    if (priceTaxMode(item.priceTaxMode) !== 'EXCL' || !(sale > 0)) return { unitPrice: '' };
    return { unitPrice: String(sale), saleSwitchPrice: String(sale) };
  }
  const switched = item.saleSwitchPrice != null && now === parseFloat(item.saleSwitchPrice);
  const lastSold = item.itemId == null && now === salePriceRefs?.get(product.name);
  const sold = item.unitPrice === '' || now === product.salePrice || switched || lastSold;
  return sold ? { unitPrice: String(product.unitPrice), saleSwitchPrice: undefined } : {};
}

/**
 * 前回売値は販売になって初めて取りに行くので、切替の瞬間には手元に無いことがある。その間は空欄にしておき（買値を残さない）、
 * 届いたらこれで埋める。切替前の行（before）なら入っていた単価、待つ間に人が打った行・品目を替えた行は null＝触らない。
 */
export function slipTypeSwitchLatePrice(
  before: SlipFormItem,
  now: SlipFormItem | undefined,
  product: Product,
  salePriceRefs: Map<string, number>,
): string | null {
  if (!now || now.unitPrice !== '' || now.productId !== before.productId) return null;
  return slipTypeSwitchItemPatch(before, product, 'SALE', salePriceRefs)?.unitPrice || null;
}

/**
 * 買取へ戻しても販売の単価が残る行か。保存済みの行は前回売値との一致を手の値として残す（{@link switchUnitPrice}）ので、
 * 留まった前回売値のまま買うと売値を払ってしまう。動かさず一言だけ出すために見分ける。
 */
export function slipTypeSwitchKeepsSalePrice(
  item: SlipFormItem,
  product: Product | undefined,
  target: string,
  salePriceRefs: Map<string, number> | null,
): boolean {
  if (isSaleSlipType(target) || !product || isManualAmountItem(item)) return false;
  if (switchUnitPrice(item, product, target, salePriceRefs).unitPrice !== undefined) return false;
  const now = parseFloat(item.unitPrice);
  return now === salePriceRefs?.get(product.name) && now !== product.unitPrice;
}

export type SlipTypeSwitchPriceKind = 'TO_SALE' | 'CLEARED' | 'TO_PURCHASE' | 'KEPT_SALE';

/** 区分の切替でこの行の単価がどう変わったか。変わらなければ null */
export function slipTypeSwitchPriceKind(
  before: string,
  patch: Partial<SlipFormItem>,
  target: string,
): SlipTypeSwitchPriceKind | null {
  if (patch.unitPrice === undefined || patch.unitPrice === before) return null;
  if (!isSaleSlipType(target)) return 'TO_PURCHASE';
  return patch.unitPrice === '' ? 'CLEARED' : 'TO_SALE';
}

/**
 * 切替で単価が変わった行の一言（大王 2026-11-06「金額が空になっても止めない・画面で一言」）。
 * mustFill は空欄にした行・販売の単価が残った行があるとき＝人が見ないといけないので警告の色で出す。
 */
export function slipTypeSwitchPriceNotice(
  t: (key: TranslationKey, params?: TranslateParams) => string,
  kinds: readonly SlipTypeSwitchPriceKind[],
): { message: string; mustFill: boolean } | null {
  const count = (kind: SlipTypeSwitchPriceKind) => kinds.filter(k => k === kind).length;
  const keys: [SlipTypeSwitchPriceKind, TranslationKey][] = [
    ['TO_SALE', 'slip.typeSwitch.priceToSale'],
    ['CLEARED', 'slip.typeSwitch.priceCleared'],
    ['TO_PURCHASE', 'slip.typeSwitch.priceToPurchase'],
    ['KEPT_SALE', 'slip.typeSwitch.priceKeptSale'],
  ];
  const parts = keys.filter(([kind]) => count(kind) > 0).map(([kind, key]) => t(key, { count: String(count(kind)) }));
  return parts.length ? { message: parts.join(' '), mustFill: count('CLEARED') > 0 || count('KEPT_SALE') > 0 } : null;
}

/**
 * 売りの控除 kg（大王 2026-10-24 問答卡）＝ (総重量 − 空車重量) × 率 / 100 を 10kg 単位に四捨五入。
 * 7590→75.9→80・6800→68→70・6310→63.1→60。率・基礎重量が 0 以下なら 0（控除なし）。
 * 後端は前端の値を信じる（SlipLineCalculator は重量控除を再計算しない）ので、口径はここ 1 か所。
 */
export function saleDeductionKg(gross: number, empty: number, ratePercent: number): number {
  const base = gross - empty;
  if (!(ratePercent > 0) || !(base > 0)) return 0;
  return Math.round(Number((base * ratePercent / 1000).toFixed(6))) * 10;
}

/** 行の文字列から {@link saleDeductionKg} を出す。控除が 0 なら空欄 */
export function saleDeductionText(gross: string | undefined, empty: string | undefined, rate: string | undefined): string {
  const kg = saleDeductionKg(parseFloat(gross ?? '') || 0, parseFloat(empty ?? '') || 0, parseFloat(rate ?? '') || 0);
  return kg > 0 ? String(kg) : '';
}

/**
 * 販売の行で「売りの控除で自動に入った重量引」と「手で打ったダスト」が両方効いているか（大王 2026-10-24 問答卡: 黄字で知らせ、止めない）。
 * 旧運用では売りの 1% を ダスト引 kg へ手で打っていたので、そのまま打つと二重に引かれる（7590 → 7430）。
 * 重量引を手で直した行は操作員が両方を見て決めたものとして知らせない。
 */
export function isSaleDoubleDeduction(
  item: Pick<SlipFormItem, 'dustRate' | 'weightDeduction' | 'autoWeightDeduction' | 'weightDeductionEdited'>,
  slipType: string | undefined,
): boolean {
  if (!isSaleSlipType(slipType) || item.weightDeductionEdited) return false;
  if (!(parseFloat(item.dustRate) > 0) || !(parseFloat(item.weightDeduction) > 0)) return false;
  return item.weightDeduction === (item.autoWeightDeduction ?? '');
}

/**
 * 商品選択の札に出す控除の小札。買取はダスト率（D5%）、販売は売りの控除 %（引1%）。
 * 販売でダスト率を出すと、当たらない 5% を当たるものと読み違える（販売のダストは空で入る）。
 */
export function pickerDeductionBadge(product: Pick<Product, 'dustRate' | 'saleDeductionRate'>, isSale: boolean): string | null {
  const rate = isSale ? Number(product.saleDeductionRate ?? 0) : Number(product.dustRate ?? 0);
  if (!(rate > 0)) return null;
  return `${isSale ? '引' : 'D'}${rate}%`;
}

/**
 * 販売伝票で当てる税抜の売値：商品マスタの売値（V171・大王 2026-10-22「売値（税抜）」）が先、
 * 無ければ前回の売値（過去の SALE 明細の最新単価）。どちらも無ければ null＝空欄で手入力。
 * source は画面の言い分け用（「売 ¥X」と「前売 ¥X」）。
 */
export function saleReferencePrice(
  product: Pick<Product, 'name' | 'salePrice'>,
  salePriceRefs: Map<string, number> | null,
): { price: number; source: 'MASTER' | 'LAST' } | null {
  if (product.salePrice != null) return { price: product.salePrice, source: 'MASTER' };
  const last = salePriceRefs?.get(product.name);
  return last != null ? { price: last, source: 'LAST' } : null;
}

/** 販売伝票の候補一覧に出す売値の一言：「売 ¥X」（マスタ）／「前売 ¥X」（前回）／未登録 */
export function saleReferenceLabel(
  t: (key: TranslationKey, params?: TranslateParams) => string,
  product: Pick<Product, 'name' | 'salePrice'>,
  salePriceRefs: Map<string, number> | null,
  locale?: string,
): string {
  const ref = saleReferencePrice(product, salePriceRefs);
  if (!ref) return t('slip.sale.priceMissing');
  return t(ref.source === 'MASTER' ? 'slip.sale.masterPrice' : 'slip.sale.previousPrice',
    { amount: ref.price.toLocaleString(locale) });
}

/**
 * 商品の固定控除 kg を行の重量控除へ当てる patch。
 * 未手入力の空欄（0 を含む）か、前の商品が自動で入れた値のままなら差し替える。手入力は 0・空欄でも残す
 * —— タンク（10kg）から鉄くず（0kg）へ選び直したら 10kg が消え、手で 12kg と直した行はそのまま。
 */
export function weightDeductionPatch(
  product: Product,
  current: SlipFormItem | undefined,
): Pick<SlipFormItem, 'weightDeduction' | 'autoWeightDeduction'> | Pick<SlipFormItem, 'autoWeightDeduction'> {
  return autoDeductionPatch((product.defaultWeightDeduction ?? 0) > 0 ? String(product.defaultWeightDeduction) : '', current);
}

/** 自動の重量控除 next を行へ当てる patch（仕入の固定控除・売りの控除 % の共通の差し替え規則） */
function autoDeductionPatch(
  next: string,
  current: SlipFormItem | undefined,
): Pick<SlipFormItem, 'weightDeduction' | 'autoWeightDeduction'> | Pick<SlipFormItem, 'autoWeightDeduction'> {
  if (current?.weightDeductionEdited) return { autoWeightDeduction: '' };
  const now = current?.weightDeduction ?? '';
  const auto = current?.autoWeightDeduction ?? '';
  const nowEmpty = !(parseFloat(now) > 0);
  if (nowEmpty || (auto !== '' && now === auto)) {
    return { weightDeduction: next, autoWeightDeduction: next };
  }
  return { autoWeightDeduction: '' };
}
