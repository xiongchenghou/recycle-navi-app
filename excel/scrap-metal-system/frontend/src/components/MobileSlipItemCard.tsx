import { oppositeUnitPrice } from '../utils/salePriceTax';
import { saleReferenceLabel } from '../utils/productPatch';
import React, { useState, useEffect, useId } from 'react';
import { toast } from 'sonner';
import type { SlipFormItem, Product } from '../types';
import {
  filterWeight, normalizeWeightBlur, filterDustRate, filterUnitPrice,
  filterAmountInput,
} from '../utils/numberInput';
import { derivePriceFromAmount, priceToInputString } from '../utils/priceFromAmount';
import { calcDustRateFromDeduction } from '../utils/calculation';
import { shouldExpandDetail, detailFilledCount, hasNegativeRawNet } from '../utils/slipItemDetail';
import { isManualAmountItem } from '../utils/slipItemManual';
import { compactEntryUnit, withEntryUnit } from '../utils/slipEntryUnits';
import { useI18n } from '../i18n/useI18n';

interface Props {
  /** View-only per-order selection; does not change row activation or saved data. */
  expanded?: boolean;
  onExpand?: () => void;
  item: SlipFormItem;
  index: number;
  active: boolean;
  isLocked: boolean;
  onUpdate: (index: number, updates: Partial<SlipFormItem>) => void;
  onClear: (index: number) => void;
  onOpenProductSelector: (index: number) => void;
  onProductNameInput: (index: number, value: string) => void;
  /** この行に出す曖昧検索の候補。PC と同じ母数を親から受ける（空/未指定なら出さない） */
  acSuggestions?: Product[];
  /** 候補を選んだとき。PC の handleAcSelect と同一 */
  onAcSelect?: (product: Product, index: number) => void;
  /** 入力欄を離れたとき（候補を閉じる） */
  onProductNameBlur?: (index: number) => void;
  /** 詳細欄の開閉。**伝票単位**で親が持つ（行ごとに開き直させないため） */
  detailOpen?: boolean;
  /** 詳細欄の開閉を切り替える（伝票の全行に効く） */
  onToggleDetail?: () => void;
  /** この行に値が入ったので開いてほしい、と親へ頼む（片方向） */
  onRequestDetailOpen?: () => void;
  guardEdit: () => boolean;
  /** 販売伝票か。調整行は外税で額が変わるため販売では受けない（PC 側と同じ規則） */
  isSaleSlip?: boolean;
  priceTaxEditable?: boolean;
  taxRate?: number;
  /** 品目の単位（V40 スナップショットの元）。kg 以外のときだけ品名の横にチップを出す */
  productUnit?: string;
  /** 販売伝票の前回売値（品目名→税抜単価）。渡されたら候補に買入単価を出さない（L-02） */
  salePriceRefs?: Map<string, number> | null;
}

type WeightField = 'grossWeight' | 'emptyWeight' | 'weightDeduction';
type NumericField = WeightField | 'dustRate' | 'unitPrice';

function hasData(item: SlipFormItem): boolean {
  return !!(
    item.productName ||
    item.grossWeight ||
    item.emptyWeight ||
    item.dustRate ||
    item.weightDeduction ||
    item.unitPrice ||
    item.amount
  );
}

function formatNumber(value: string): string {
  if (!value) return '—';
  const num = parseFloat(value);
  if (isNaN(num)) return value;
  return num.toLocaleString('ja-JP');
}

/** Scroll the input's parent card into view on focus (for mobile keyboard) */
function scrollOnFocus(e: React.FocusEvent<HTMLInputElement>) {
  const target = e.currentTarget;
  setTimeout(() => {
    if (target.isConnected && document.activeElement === target) {
      target.scrollIntoView({ behavior: 'auto', block: 'nearest' });
    }
  }, 180);
}

const MobileSlipItemCard: React.FC<Props> = ({
  expanded = true,
  onExpand,
  item,
  index,
  active,
  isLocked,
  onUpdate,
  onClear,
  onOpenProductSelector,
  onProductNameInput,
  acSuggestions,
  onAcSelect,
  onProductNameBlur,
  detailOpen: detailOpenProp,
  onToggleDetail,
  onRequestDetailOpen,
  guardEdit,
  isSaleSlip = false,
  priceTaxEditable = false,
  taxRate = 10,
  productUnit,
  salePriceRefs = null,
}) => {
  const { t, locale } = useI18n();
  const unit = productUnit || 'kg';
  const fieldId = useId();
  // 金額直接入力（単価の逆算）: PC 版と同じ交互。編集中だけドラフトを持つ
  // 焦点だけでは編集扱いにしない（PC 版と同じ）。再計算後も未編集なら単価を保つ。
  const [amountDraft, setAmountDraft] = useState<{ value: string; edited: boolean } | null>(null);
  // ダスト引 kg の直接入力（率の逆算）: 同上。PC 版と対称にしておく
  const [dustKgDraft, setDustKgDraft] = useState<string | null>(null);

  // 詳細欄（皮重・ダスト%・ダスト引・重量引）の開閉。
  //
  // ⚠️ **開閉は行ごとではなく伝票ごと**。状態は親（SlipForm）が持ち、全行が共有する。
  // 以前は行ごとの useState だったため、詳細を使う伝票では 1 行ずつ開く必要があった。
  // 本番実測（直近1年・作廃除く 43,000 行）:
  //   ・83.1% の行はこの 3 項目を 1 つも使わない → 既定で畳むのは正しい
  //   ・しかし**使う伝票では 55.6% が全行で使い、平均 73.2% の行が使う** → 使うときは「まとめて」
  // つまり「たまに 1 行だけ開く」ではなく「この伝票は詳細を使う／使わない」が実態。
  // 大王の指摘（2026-08-14）「不得不总频繁折叠展开」はこの食い違いが出ていた。
  const detailOpen = detailOpenProp ?? false;
  const detailCount = detailFilledCount(item);
  const netNegative = hasNegativeRawNet(item);
  // 値が入ったら開く（閉じるのはユーザーだけ）。品目選択で既定ダスト率が入る場合を拾う。
  // 「畳んだせいで入力済みの値が見えない」を作らないための片方向の同期
  useEffect(() => {
    if (shouldExpandDetail(item)) onRequestDetailOpen?.();
  }, [item.emptyWeight, item.dustRate, item.dustDeduction, item.weightDeduction]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * ダスト引 kg の確定: 入力された kg から率(%)を逆算する。
   * 保存されるのは率のまま（kg は派生値）— 総重量を打ち直せば kg が追随する関係を壊さない。
   */
  const commitDustKg = (raw: string) => {
    if (raw === '' || raw === '.') {
      if (item.dustRate) onUpdate(index, { dustRate: '' });
      return;
    }
    const target = parseFloat(raw);
    if (!Number.isFinite(target) || target < 0) return;
    const base = (parseFloat(item.grossWeight) || 0) - (parseFloat(item.emptyWeight) || 0);
    if (!(base > 0)) {
      toast.error(t('ui.slip.item.toast.dustKgNeedsWeight'));
      return;
    }
    if (target > base) {
      toast.error(t('ui.slip.item.toast.dustExceedsBase', { weight: base }));
      return;
    }
    const rate = calcDustRateFromDeduction(base, target);
    onUpdate(index, { dustRate: rate > 0 ? String(rate) : '' });
  };

  const commitAmount = (raw: string) => {
    const current = item.amount ? parseInt(item.amount, 10) : null;

    // 空にして確定 → 単価ごと消す。ただし調整行は単価が元から空なので、単価を消すだけでは
    // 何も起きず、store の「調整行の金額は温存する」枝によって同じ額が戻ってくる
    // = キーボードで消せない。行の形で分岐して、調整行は金額そのものを消す（PC 版と同一）
    if (raw === '' || raw === '-') {
      if (isManualAmountItem(item)) {
        onUpdate(index, { amount: '', unitPrice: '' });
      } else if (current !== null) {
        onUpdate(index, { unitPrice: '' });
      }
      return;
    }
    const target = parseInt(raw, 10);
    if (!Number.isFinite(target) || target === current) return;

    // 重量群も単価も空の行は逆算する相手が無い。ここが「金額だけの調整行」
    // （運賃・ダスト費の控除）の入口。判定は行の形そのもの（PC 版 SlipForm と同一規則）
    const nothingToDeriveFrom =
      !parseFloat(item.grossWeight) && !parseFloat(item.emptyWeight) &&
      !parseFloat(item.weightDeduction) && !parseFloat(item.dustRate) &&
      !parseFloat(item.unitPrice);
    if (nothingToDeriveFrom) {
      if (isSaleSlip) {
        toast.error(t('ui.slip.item.toast.amountOnlyNotForSale'));
        return;
      }
      onUpdate(index, { amount: String(target) });
      return;
    }

    const net = parseFloat(item.netWeight);
    if (!(net > 0)) {
      toast.error(t('ui.slip.item.toast.amountNeedsWeight'));
      return;
    }
    const r = derivePriceFromAmount(net, target, !isSaleSlip);
    if (!r.ok) {
      toast.error(r.reason === 'NET_ZERO'
        ? t('ui.slip.item.toast.amountNetZero')
        : t('ui.slip.item.toast.unitPriceOverLimit'));
      return;
    }
    onUpdate(index, { unitPrice: priceToInputString(r.price) });
    if (!r.exact) {
      const diff = r.achievedAmount - target;
      toast.info(t('ui.slip.item.toast.amountRounded', {
        requested: target.toLocaleString(),
        achieved: r.achievedAmount.toLocaleString(),
        diff: `${diff > 0 ? '+' : ''}${diff}`,
      }), { duration: 6000 });
    }
  };

  // Don't render if not active and no data
  if (!active && !hasData(item)) return null;

  /** 欄ごとの入力フィルタ（PC版と対称。かつて半角化のみで英字が素通りし NaN になっていた） */
  const handleNumericChange = (field: NumericField, value: string) => {
    if (!guardEdit()) return;
    const filtered =
      field === 'dustRate' ? filterDustRate(value)
      : field === 'unitPrice' ? filterUnitPrice(value)
      : filterWeight(value);
    onUpdate(index, {
      [field]: filtered,
      ...(field === 'weightDeduction' ? { weightDeductionEdited: true } : {}),
    });
  };

  /** 重量欄の blur 整形（'1.' → '1'、'.5' → '0.5'。数値は変えない） */
  const handleWeightBlur = (field: WeightField, value: string) => {
    if (!guardEdit()) return;
    const normalized = normalizeWeightBlur(value);
    if (normalized !== value) onUpdate(index, { [field]: normalized });
  };

  const itemHasData = hasData(item);
  const cardClasses = [
    'mobile-entry-item rounded-lg border border-line bg-surface-card mb-3',
    // 完了伝票は「紙」になる（PC 側と同じ扱い）。opacity で薄めると数字が読めなくなり、
    // 再印刷・金額確認という完了伝票の主用途を邪魔する
    isLocked ? 'pointer-events-none slip-paper' : '',
    !active ? 'opacity-50' : '',
    active && itemHasData ? 'mobile-entry-item--filled' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const inputClasses =
    'w-full border border-line rounded-md px-2 bg-surface-input text-content text-sm focus:ring-1 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all';

  // ⚠️ インライン style は `min-h-touch` に**必ず勝つ**ので、ここが実効値。
//    44 を直書きしていたため、class をいくら足しても 44 のままだった（2026-08-17 実測）。
const inputStyle: React.CSSProperties = { minHeight: 'var(--touch-min)' };

  const disabled = !active || isLocked;

  if (!expanded && !itemHasData) {
    return <button type="button" className="mobile-entry-add" onClick={onExpand} disabled={!active}>
      + {t('slip.mobile.addItem')} · {index + 1} / 7
    </button>;
  }

  if (!expanded) {
    return (
      <button type="button" className="mobile-entry-summary" onClick={onExpand}
        aria-expanded={false} disabled={!active && !itemHasData}>
        <span className="mobile-entry-summary__number">{index + 1}</span>
        <span className="mobile-entry-summary__body">
          <strong>{item.productName || t('ui.slip.item.productPlaceholder')}</strong>
          <span>{item.netWeight || item.grossWeight || '—'} {productUnit || 'kg'}
            <span aria-hidden="true"> × </span>¥{formatNumber(item.unitPrice)}
          </span>
          {detailCount > 0 && <span className="mobile-entry-summary__deductions">
            {item.emptyWeight && Number(item.emptyWeight) !== 0 ? `${withEntryUnit(t('ui.slip.item.tareWeight'), unit)} ${item.emptyWeight} · ` : ''}
            {item.dustRate && Number(item.dustRate) !== 0 ? `${t('ui.slip.item.dustRate')} ${item.dustRate}% · ` : ''}
            {item.weightDeduction && Number(item.weightDeduction) !== 0 ? `${withEntryUnit(t('ui.slip.item.weightDeduction'), unit)} ${item.weightDeduction}` : ''}
          </span>}
        </span>
        {netNegative && <span className="mobile-entry-summary__error">{t('slip.mobile.invalidWeight')}</span>}
        <span className="mobile-entry-summary__amount">¥{formatNumber(item.amount)}</span>
      </button>
    );
  }

  return (
    <div className={cardClasses} data-mobile-editor={index}>
      {/* Header: index, product name, clear button */}
      <div className="mobile-entry-item__header flex items-center gap-2 px-3 py-2 border-b border-line bg-surface-alt">
        <span className="text-xs font-bold text-content-secondary shrink-0">#{index + 1}</span>
        <span className="text-xs text-content-secondary shrink-0">{t('ui.slip.item.productLabel')}</span>
        {/* ⚠️ この枠に onClick を付けないこと。
            以前は枠ごと「タップ＝商品選択パネルを開く」だったので、**入力欄に指が届かず
            文字を打てなかった** — PC では打てるのにモバイルでは打てない、という非対称になっていた。
            打てないと「まだマスタに無い品名を、その場で新しい商品として入れる」運用ができない
            （打った名前は保存時に後端が自動で商品を作る = auto_created）。
            大王の指示（2026-08-14）:「pc も手機も、商品選択を出すのはボタンを押したときだけ」。
            → 枠は当たり判定を持たない。パネルを開くのは右の「選択」ボタンだけ。 */}
        <div className="flex-1 relative">
          <input
            type="text"
            aria-label={`${t('ui.slip.item.productLabel')} ${index + 1}`}
            data-entry-row={index}
            data-entry-field="productName"
            title={item.productName || undefined}
            className={`${inputClasses} flex-1 ${item.productName ? 'font-bold' : ''}`}
            style={inputStyle}
            value={item.productName}
            disabled={disabled}
            placeholder={t('ui.slip.item.productPlaceholder')}
            onChange={(e) => {
              if (!guardEdit()) return;
              onProductNameInput(index, e.target.value);
            }}
            onFocus={scrollOnFocus}
            onBlur={() => onProductNameBlur?.(index)}
          />
          {/* 曖昧検索の候補。PC と同じ母数・同じ並び（漢字/かな/ローマ字/拼音/英語）。
              候補を出しても**確定は任意** — そのまま打ち切れば新しい品名として通る */}
          {acSuggestions && acSuggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-0.5 z-50 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface-card shadow-xl">
              {acSuggestions.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  // onMouseDown だと onBlur より先に走り、モバイルでは onClick が来ない端末がある。
                  // 指で押す前提なので onPointerDown で確定する（blur による閉鎖に先んじる）
                  onPointerDown={(e) => { e.preventDefault(); onAcSelect?.(p, index); }}
                  className="w-full text-left px-3 py-2 flex items-center gap-2 text-sm border-b border-line last:border-0 text-content active:bg-surface-hover"
                  style={{ minHeight: 'var(--touch-min)' }}
                >
                  <span className="font-medium flex-1 truncate">{p.name}</span>
                  {/* 販売伝票では買入単価を出さない（前回売値 or 未登録。L-02・PC 側と対称） */}
                  {salePriceRefs ? (
                    <span className="text-xs text-content-tertiary shrink-0">
                      {saleReferenceLabel(t, p, salePriceRefs, locale)}
                    </span>
                  ) : (
                    <span className="text-xs text-content-tertiary shrink-0">¥{p.unitPrice}</span>
                  )}
                  {p.dustRate > 0 && (
                    <span className="text-[10px] text-content-tertiary shrink-0">{p.dustRate}%</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
        {/* 単位が kg 以外（タイヤ=本 等）の品目チップ。重量欄の kg 見出しだけだと
            「5本」を 5kg と誤読する（L-04・PC 行内チップと対称） */}
        {productUnit && productUnit !== 'kg' && compactEntryUnit(unit) && (
          <span
            title={t('slip.items.unitHelp', { unit: productUnit })}
            className="shrink-0 px-1 rounded text-[10px] font-bold bg-surface-alt text-content-secondary"
          >
            {productUnit}
          </span>
        )}
        {/* 完了伝票では操作子そのものを描かない。押せないボタンを紙の上に残すと
            「編集できそう」に見え、視覚誘導を裏切る（PC 側の備考 ▼ と同じ扱い）。
            未入力行での薄い表示は編集中の既存挙動なのでそのまま */}
        {!isLocked && (
          <>
            <button
              type="button"
              className="shrink-0 px-3 max-md:min-h-touch text-sm md:px-2 md:py-1 md:text-xs rounded bg-blue-500 text-white hover:bg-blue-600 transition-colors disabled:opacity-40"
              style={{ minHeight: 'var(--touch-min)' }}
              disabled={disabled}
              onClick={() => {
                if (!guardEdit()) return;
                onOpenProductSelector(index);
              }}
            >
              {t('ui.slip.item.selectProduct')}
            </button>
            <button
              type="button"
              className="shrink-0 w-8 h-8 min-w-touch min-h-touch flex items-center justify-center rounded text-red-400 hover:bg-red-50 hover:text-red-600 transition-colors disabled:opacity-40"
              disabled={disabled}
              onClick={() => {
                if (!guardEdit()) return;
                onClear(index);
              }}
              title={t('ui.common.clear')}
            >
              ✕
            </button>
          </>
        )}
      </div>

      {/* 主経路: 毎回打つのは 総重量 と 単価 だけ。2 列にして指のあたりを広く取る */}
      <div className="grid grid-cols-2 gap-2 px-3 py-2 border-b border-line">
        <div>
          <label htmlFor={`${fieldId}-slip-item-gross-${index}`} className="block break-words text-[10px] text-content-secondary mb-0.5">{unit !== 'kg' ? `${t('slip.mobile.quantity')}（${unit}）` : t('ui.slip.item.grossWeight')}</label>
          <input id={`${fieldId}-slip-item-gross-${index}`}
            data-entry-row={index}
            data-entry-field="grossWeight"
            type="text"
            inputMode="decimal"
            aria-invalid={netNegative || undefined}
            className={inputClasses}
            style={inputStyle}
            value={item.grossWeight}
            disabled={disabled}
            onChange={(e) => handleNumericChange('grossWeight', e.target.value)}
            onBlur={() => handleWeightBlur('grossWeight', item.grossWeight)}
            onFocus={scrollOnFocus}
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-slip-item-price-${index}`} className="block break-words text-[10px] text-content-secondary mb-0.5">{withEntryUnit(t('ui.slip.item.unitPrice'), unit)}</label>
          <input id={`${fieldId}-slip-item-price-${index}`}
            data-entry-row={index}
            data-entry-field="unitPrice"
            type="text"
            inputMode="numeric"
            className={inputClasses}
            style={inputStyle}
            value={item.unitPrice}
            disabled={disabled}
            onChange={(e) => handleNumericChange('unitPrice', e.target.value)}
            onFocus={scrollOnFocus}
          />
          {/* 行ごとの「抜/込」札は撤去（2026-10-05 整単化・税別は明細の上の二択）。税込で単価が空のときだけ前回税抜の換算を添える */}
          {isSaleSlip && priceTaxEditable && item.priceTaxMode === 'INCL' && !item.unitPrice && salePriceRefs?.get(item.productName) != null
            && <span className="mt-1 block text-xs text-content-secondary break-words" data-sale-previous-incl>
              {t('slip.sale.priceTax.previousIncl', { price: salePriceRefs.get(item.productName)!.toLocaleString(),
                incl: oppositeUnitPrice(salePriceRefs.get(item.productName)!, 'EXCL', taxRate) })}</span>}

        </div>
      </div>

      {/* 詳細（低頻度）: 皮重・ダスト%・ダスト引・重量引。
          既定で畳み、値が入っている行は自動で開く（slipItemDetail.ts が判定）。
          **開閉は伝票の全行に効く** — 「全行」の表示はそれを名乗るため（黙って他の行が動くのを防ぐ） */}
      <button
        type="button"
        onClick={() => onToggleDetail?.()}
        aria-expanded={detailOpen}
        className="w-full flex items-center justify-between px-3 min-h-touch text-xs border-b border-line text-content-secondary hover:bg-surface-hover transition-colors"
      >
        <span className="flex items-center gap-1.5">
          {t('ui.slip.item.detailToggle')}
          {!detailOpen && detailCount > 0 && (
            <span className="px-1 rounded bg-surface-alt text-content font-semibold tabular-nums">{detailCount}</span>
          )}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="text-content-tertiary">{t('ui.slip.item.detailAllRows')}</span>
          <span className={`transition-transform duration-200 ${detailOpen ? 'rotate-180' : ''}`}>▼</span>
        </span>
      </button>
      {detailOpen && (
        <div className="grid grid-cols-2 gap-2 px-3 py-2 border-b border-line bg-surface-alt/40">
          <div>
            <label htmlFor={`${fieldId}-slip-item-tare-${index}`} className="block break-words text-[10px] text-content-secondary mb-0.5">{withEntryUnit(t('ui.slip.item.tareWeight'), unit)}</label>
            <input id={`${fieldId}-slip-item-tare-${index}`}
              data-entry-row={index}
              data-entry-field="emptyWeight"
              type="text"
              inputMode="decimal"
              aria-invalid={netNegative || undefined}
              className={inputClasses}
              style={inputStyle}
              value={item.emptyWeight}
              disabled={disabled}
              onChange={(e) => handleNumericChange('emptyWeight', e.target.value)}
              onBlur={() => handleWeightBlur('emptyWeight', item.emptyWeight)}
              onFocus={scrollOnFocus}
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-slip-item-dust-${index}`} className="block text-[10px] text-content-secondary mb-0.5">{t('ui.slip.item.dustRate')}</label>
            {/* PC版と対称: 空欄は「未指定」ではなく 0% */}
            <input id={`${fieldId}-slip-item-dust-${index}`}
              data-entry-row={index}
              data-entry-field="dustRate"
              type="text"
              inputMode="decimal"
              className={inputClasses}
              style={inputStyle}
              value={item.dustRate}
              disabled={disabled}
              onChange={(e) => handleNumericChange('dustRate', e.target.value)}
              onFocus={scrollOnFocus}
              placeholder="0"
              title={t('ui.slip.item.dustRateHint')}
            />
          </div>
          <div>
            {/* 率ではなく重さで見当をつける時の入口。入れると率(%)を逆算する
                （保存されるのは率のまま — 総重量を打ち直せば kg が追随する） */}
            <label htmlFor={`${fieldId}-slip-item-dustkg-${index}`} className="block break-words text-[10px] text-content-secondary mb-0.5">{withEntryUnit(t('ui.slip.item.dustDeduction'), unit)}</label>
            <input id={`${fieldId}-slip-item-dustkg-${index}`}
              data-entry-row={index}
              data-entry-field="dustDeduction"
              type="text"
              inputMode="decimal"
              className={inputClasses}
              style={inputStyle}
              value={dustKgDraft !== null ? dustKgDraft : item.dustDeduction}
              disabled={disabled}
              onFocus={(e) => { setDustKgDraft(item.dustDeduction || ''); scrollOnFocus(e); }}
              onChange={(e) => { if (guardEdit()) setDustKgDraft(filterWeight(e.target.value)); }}
              onBlur={() => {
                const draft = dustKgDraft;
                setDustKgDraft(null);
                if (draft !== null && guardEdit()) commitDustKg(draft);
              }}
              placeholder="0.0"
              title={withEntryUnit(t('ui.slip.item.dustDeductionHint'), unit)}
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-slip-item-deduct-${index}`} className="block break-words text-[10px] text-content-secondary mb-0.5">{withEntryUnit(t('ui.slip.item.weightDeduction'), unit)}</label>
            <input id={`${fieldId}-slip-item-deduct-${index}`}
              data-entry-row={index}
              data-entry-field="weightDeduction"
              type="text"
              inputMode="decimal"
              className={inputClasses}
              style={inputStyle}
              value={item.weightDeduction}
              disabled={disabled}
              onChange={(e) => handleNumericChange('weightDeduction', e.target.value)}
              onBlur={() => handleWeightBlur('weightDeduction', item.weightDeduction)}
              onFocus={scrollOnFocus}
            />
          </div>
        </div>
      )}

      <p className="mobile-entry-item__validation" aria-live="polite">{netNegative ? t('slip.mobile.invalidWeight') : ''}</p>
      {/* Row 3: calculated display */}
      <div className="mobile-entry-item__result flex items-center justify-between px-3 py-2.5 bg-surface-alt">
        <div className="flex items-center gap-4 text-xs">
          {/* ダスト引はすぐ上の入力欄に出ているので、ここでは繰り返さない
              （3 つ並べると 375px で「金額:」まで押し出されて折り返す） */}
          <span className={`text-content-secondary ${compactEntryUnit(unit) ? 'whitespace-nowrap' : 'min-w-0 break-words'}`}>
            {t('ui.slip.item.netWeightLabel')}{' '}
            <span className="text-content font-medium">{netNegative ? t('slip.mobile.invalidWeightShort') : `${item.netWeight || '—'} ${unit}`}</span>
          </span>
        </div>
        <div className="flex items-center justify-end gap-1">
          <span className="text-xs text-content-secondary">{t('ui.slip.item.amountLabel')}</span>
          {/* 入力すると単価を逆算（金額自体は常に floor(正味×単価) の計算値） */}
          <input
            type="text"
            aria-label={`${t('ui.slip.item.amountLabel')} ${index + 1}`}
            data-entry-row={index}
            data-entry-field="amount"
            inputMode="numeric"
            value={amountDraft !== null
              ? amountDraft.value
              : (item.amount ? `¥${formatNumber(item.amount)}` : '')}
            onFocus={(e) => {
              setAmountDraft({ value: item.amount ? String(parseInt(item.amount)) : '', edited: false });
              scrollOnFocus(e);
            }}
            onChange={(e) => {
              if (!guardEdit()) return;
              setAmountDraft({ value: filterAmountInput(e.target.value), edited: true });
            }}
            onBlur={() => {
              const draft = amountDraft;
              setAmountDraft(null);
              if (draft?.edited && guardEdit()) commitAmount(draft.value);
            }}
            placeholder="—"
            disabled={isLocked || !active}
            className={`w-28 max-md:min-h-touch text-right text-lg font-bold bg-transparent border-b border-line focus:border-blue-400 outline-none ${
              item.amount ? 'text-emerald-600' : 'text-content-secondary'
            }`}
          />
        </div>
      </div>
    </div>
  );
};

export default MobileSlipItemCard;
