import { useEffect, useRef, useState, type Ref } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../i18n/useI18n';
import { offSlipChargeApi } from '../api/offSlipCharges';
import type { OffSlipChargeLine } from '../types';
import { isFieldGarbageLine } from '../utils/fieldGarbage';
import { isWeighedOffSlip, lineFromType, normalizeOffSlipQuantity, offSlipAmount, weighedOffSlipQuantity } from '../utils/offSlipCharges';

/** ゴミ行の斜線の地（系統の他所では使わない＝「紙に出ない行」の印・D 草稿 v3 ⑥）。明暗どちらの地でも見えるよう灰の半透明 */
const GOMI_STRIPES = 'repeating-linear-gradient(135deg, rgba(120,120,128,0.08) 0 8px, rgba(120,120,128,0.18) 8px 16px)';

/**
 * 開単のゴミ行（裁定 151〔仮番〕・D 草稿 v3 TYNZNahEs75mYSDJVAneib）。
 * 明細の表の<b>貨物行の一番下</b>に、表と同じ 10 列で出す。<b>7 行に数えない・紙に刷らない・合計／税に入らない</b>。
 * 行番号の所に「ゴミ」・品名の後ろに「紙に出ない」・単価と金額は赤の負数。打つのは重量だけ（単価もこの伝票だけ直せる）。
 * 外場が総重量・皮重で量った行（V187・D 草稿 3DUeBkSR 案 1）は皮重の欄にも数を出し、どちらを直しても正味＝総重量 − 皮重。
 * 貨物がちょうど 7 行のときは最初のゴミ行の上を点線にし「ここから下は紙に出ません」を<b>浮かせて</b>書く（行を足さない・裁定 111）。
 */
export function OffSlipChargeRows({ lines, locked, onChange, cutLine, focusRequest }: {
  lines: readonly OffSlipChargeLine[];
  locked: boolean;
  onChange: (next: OffSlipChargeLine[]) => void;
  /** 貨物がちょうど 7 行（utils/offSlipCharges.gomiPaperCutLine） */
  cutLine: boolean;
  /** 増えるたびに最後のゴミ行の重量へ焦点（「＋ ゴミ」・Ctrl+G の直後） */
  focusRequest: number;
}) {
  const { t } = useI18n();
  const lastQuantityRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (focusRequest > 0) lastQuantityRef.current?.focus({ preventScroll: false });
  }, [focusRequest]);
  if (lines.length === 0) return null;
  const patch = (index: number, change: Partial<OffSlipChargeLine>) =>
    onChange(lines.map((l, i) => (i === index ? { ...l, ...change } : l)));
  const dash = <span className="text-content-tertiary" aria-hidden="true">—</span>;
  return (
    <>
      {lines.map((line, index) => {
        const cut = cutLine && index === 0;
        const cell = 'px-2 py-[var(--slip-cell-py)] text-right tabular-nums';
        const quantity = normalizeOffSlipQuantity(line.quantity, line.unitKind);
        const amount = offSlipAmount(line.quantity, line.unitPrice);
        const weighed = isWeighedOffSlip(line);
        const weigh = (grossWeight: number, tareWeight: number) =>
          patch(index, { grossWeight, tareWeight, quantity: weighedOffSlipQuantity(grossWeight, tareWeight) });
        return (
          // 点線は行に直接（表の divide-y が td の上罫を上書きするため）
          <tr key={`${line.chargeTypeId}-${index}`} data-testid="off-slip-row"
            style={{ backgroundImage: GOMI_STRIPES, ...(cut ? { borderTop: '2px dashed #8e8e93' } : {}) }}>
            <td className={`${cell} relative !px-0 !text-center`}>
              {cut && (
                <span data-testid="off-slip-cut" className="pointer-events-none absolute -top-[9px] left-1 z-10 whitespace-nowrap rounded bg-surface-card px-1.5 text-[11px] font-bold leading-[16px] text-content-secondary">
                  {t('offSlip.entry.cutLine')}
                </span>
              )}
              <span className="inline-block whitespace-nowrap rounded bg-gray-700 px-1 text-[10px] font-bold leading-4 text-white dark:bg-gray-300 dark:text-gray-900">{t('offSlip.entry.tag')}</span>
            </td>
            <td className={`${cell} !text-left`}>
              <span className="font-bold text-content">{line.name}</span>
              <span className="ml-2 inline-block rounded border-[1.5px] border-gray-700 px-1 text-xs font-bold leading-[18px] text-gray-700 dark:border-gray-300 dark:text-gray-300">{t('offSlip.entry.notOnPaper')}</span>
              {/* 外場が量ったゴミ行（契約 §3）。行と一緒に出て後から出入りしないので、他を動かさない（裁定 111） */}
              {isFieldGarbageLine(line) && (
                <span data-testid="off-slip-field-chip" className="ml-2 inline-block whitespace-nowrap rounded bg-amber-100 px-1 text-xs font-bold leading-[18px] text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{t('offSlip.entry.fromField')}</span>
              )}
            </td>
            <td className={cell}>
              <span className="inline-flex items-center gap-1">
                <NumberCell
                  inputRef={index === lines.length - 1 ? lastQuantityRef : undefined}
                  value={weighed ? line.grossWeight as number : line.quantity}
                  disabled={locked}
                  ariaLabel={t('offSlip.entry.quantity', { name: line.name })}
                  testId="off-slip-quantity"
                  normalize={(n) => normalizeOffSlipQuantity(n, line.unitKind)}
                  onCommit={(next) => (weighed ? weigh(next, line.tareWeight as number) : patch(index, { quantity: next }))}
                />
                {line.unitKind === 'PIECE' && <span className="text-xs text-content-tertiary">{line.unitLabel}</span>}
              </span>
            </td>
            <td className={cell}>
              {weighed ? (
                <NumberCell
                  value={line.tareWeight as number}
                  disabled={locked}
                  ariaLabel={t('offSlip.entry.tare', { name: line.name })}
                  testId="off-slip-tare"
                  normalize={(n) => normalizeOffSlipQuantity(n, 'KG')}
                  onCommit={(next) => weigh(line.grossWeight as number, next)}
                />
              ) : dash}
            </td>
            <td className={cell}>{dash}</td>
            <td className={cell}>{dash}</td>
            <td className={`${cell} text-content`}>{quantity > 0 ? quantity.toLocaleString(undefined, { minimumFractionDigits: line.unitKind === 'PIECE' ? 0 : 1 }) : dash}</td>
            <td className={cell}>
              {/* 打つのは正の数・見せるのは負（系統が引く額として扱う・D 草稿 v3「単価」） */}
              <span className="inline-flex items-center justify-end gap-0.5 font-bold text-red-600 dark:text-red-400">
                <span aria-hidden="true">−</span>
                <NumberCell
                  value={line.unitPrice}
                  disabled={locked}
                  ariaLabel={t('offSlip.entry.unitPrice', { name: line.name })}
                  testId="off-slip-unit-price"
                  normalize={(n) => Math.max(0, Math.round(n))}
                  onCommit={(unitPrice) => patch(index, { unitPrice })}
                  tone="red"
                />
              </span>
            </td>
            <td className={`${cell} text-base font-bold text-red-600 dark:text-red-400`} data-testid="off-slip-amount">
              {amount > 0 ? `−¥${amount.toLocaleString()}` : '¥0'}
            </td>
            <td className={`${cell} !text-center`}>
              <button type="button" disabled={locked} onClick={() => onChange(lines.filter((_, i) => i !== index))}
                aria-label={t('offSlip.entry.remove', { name: line.name })}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-content-tertiary hover:bg-red-500 hover:text-white disabled:opacity-30">
                ✕
              </button>
            </td>
          </tr>
        );
      })}
    </>
  );
}

/** 入力中の「12.」を壊さないため、字は手元に持ち、確かな数になったときだけ渡す */
function NumberCell({ value, disabled, ariaLabel, testId, normalize, onCommit, inputRef, tone }: {
  value: number;
  disabled: boolean;
  ariaLabel: string;
  testId: string;
  normalize: (n: number) => number;
  onCommit: (n: number) => void;
  inputRef?: Ref<HTMLInputElement>;
  tone?: 'red';
}) {
  const [text, setText] = useState(value ? String(value) : '');
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(value ? String(value) : ''); }, [value]);
  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="decimal"
      value={text}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={testId}
      onFocus={() => { focused.current = true; }}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d.]/g, '');
        setText(raw);
        const n = Number(raw);
        if (raw !== '' && Number.isFinite(n)) onCommit(normalize(n));
        else if (raw === '') onCommit(0);
      }}
      onBlur={() => { focused.current = false; setText(value ? String(value) : ''); }}
      className={`h-[var(--slip-input-h)] w-20 rounded border border-line bg-surface-input px-2 text-right text-base tabular-nums outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-200 disabled:cursor-not-allowed disabled:bg-surface-alt disabled:text-content-tertiary ${tone === 'red' ? 'font-bold text-red-600 dark:text-red-400' : 'text-content'}`}
    />
  );
}

/**
 * ゴミ行の席（大王 11-21「合计下面一大块白」→ D 稿 v2「甲」）。新しい配置で画面に余裕があるとき、ゴミ行が無くても
 * 同じ 74px の席を最初から取っておき「ゴミ処分費 なし」と書く —— ゴミを足しても他の行は 1px も動かない（裁定 111）。
 * 足し方の一言は打てる買取伝票だけ（印刷後・販売には出さない）。列数はこの表の <th> の数。
 */
export function OffSlipSlotRow({ hint }: { hint: boolean }) {
  const { t } = useI18n();
  return (
    <tr data-testid="off-slip-slot" aria-hidden="true">
      <td colSpan={10} className="px-3 text-left">
        <span className="text-[15px] font-bold text-content-tertiary">{t('offSlip.entry.slotNone')}</span>
        {hint && <span data-testid="off-slip-slot-hint" data-no-jump="reserved" className="ml-3 whitespace-nowrap text-[13px] text-content-tertiary">{t('offSlip.entry.slotHint')}</span>}
      </td>
    </tr>
  );
}

/**
 * 「＋ ゴミ」（D 草稿 v3 ②）: 押すと菜単を出さずに最下へゴミ 1 行（単価は後台のゴミの単価・無ければ後端が 150 で作る）。
 * 買取だけ。販売では外寸を残して見えなくする（隣の釦を動かさない・裁定 111）。
 */
export function GomiAddButton({ visible, disabled, onAdd, outline = false }: {
  visible: boolean;
  disabled: boolean;
  onAdd: (line: OffSlipChargeLine) => void;
  /** 新しい配置（右の大秤の列あり）: 白地に枠（「✂ 分割」と同じ）。この列で青いのは「行を追加」だけ（D 稿 v2 ⑤） */
  outline?: boolean;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  // 外寸 100px 固定の席（大王 11-08・言語で幅を変えない＝英語「+ Garbage」97px が収まる幅・裁定 111）
  return (
    <button type="button" data-testid="off-slip-add"
      disabled={!visible || disabled || busy}
      aria-hidden={visible ? undefined : true}
      tabIndex={visible ? undefined : -1}
      onClick={() => { void addGomiLine(setBusy, onAdd, t('offSlip.entry.loadFailed')); }}
      className={`w-[6.25rem] shrink-0 whitespace-nowrap text-center rounded-md border px-2 py-0.5 !text-sm font-bold shadow-sm disabled:opacity-40 ${outline
        ? 'border-line bg-surface-card text-content hover:border-blue-400 hover:text-blue-600'
        : 'border-gray-700 bg-gray-700 text-white hover:bg-gray-800 dark:border-gray-300 dark:bg-gray-300 dark:text-gray-900'} ${visible ? '' : 'invisible'}`}>
      {t('offSlip.entry.add')}
    </button>
  );
}

/** 「＋ ゴミ」と Ctrl+G の共通: ゴミの種類を引いて 1 行作る（失敗は toast・行は足さない） */
export async function addGomiLine(
  setBusy: (busy: boolean) => void,
  onAdd: (line: OffSlipChargeLine) => void,
  failedText: string,
): Promise<void> {
  setBusy(true);
  try {
    const r = await offSlipChargeApi.gomi();
    onAdd(lineFromType(r.data));
  } catch {
    toast.error(failedText);
  } finally {
    setBusy(false);
  }
}
