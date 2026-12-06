import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import Modal from './ui/Modal';
import SelectField from './ui/SelectField';
import { calcTax } from '../utils/calculation';
import { ROWS_PER_SLIP } from '../utils/slipContinuation';
import { isSubmittableItem } from '../utils/slipTabState';
import { STAMP_DUTY_AMOUNT } from '../utils/slipCashAdjustments';
import {
  MAX_SPLIT_PARTS, addSplitPart, deriveSplitParts, moveWholeRow, movesOf, setSplitGomiAt, setSplitMove, setSplitParty,
  setSplitPayment, setSplitWdAt, splitAmountDiff, splitBaseWeight, splitCellState, splitGomiAt, splitHolderGroups,
  splitIssues, splitPadInput, splitPaymentOf, splitRowNet, splitWdRows, wholeOf,
  type SlipSplitPlan, type SplitIssue, type SplitParty,
} from '../utils/slipSplit';
import type { PaymentMethod } from '../utils/payables';
import type { SlipFormItem } from '../types';

/** 枚の色（D 草稿 v1: 1 = 青・2 = 緑・3 = 紫） */
const PART_COLORS = ['#0071e3', '#248a3d', '#af52de'];
const kg = (n: number) => n.toLocaleString('ja-JP', { maximumFractionDigits: 2 });
const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
const PARTIES: SplitParty[] = ['SAME', 'OTHER_PERSONAL', 'OTHER_CORPORATE'];
const PARTY_LABEL: Record<SplitParty, TranslationKey> = { SAME: 'slip.split.board.same', OTHER_PERSONAL: 'slip.split.board.otherPerson', OTHER_CORPORATE: 'slip.split.board.company' };
const PAYMENTS: { value: PaymentMethod; label: TranslationKey }[] = [
  { value: 'CASH', label: 'slip.payment.cash' }, { value: 'MONTHLY', label: 'slip.payment.monthly' },
  { value: 'TRANSFER', label: 'slip.payment.transfer' }, { value: 'PAY_LATER', label: 'slip.payment.payLater' },
];

/**
 * 分け台（D 草稿 Tjm2goYCC2oBR9JSr2QB2d v1・大王 2026-10-30「照这版做」・正本 split-slip-spec-20261027 第三節）。
 *
 * <p>開単頁の上に出る大きい窓。表は 行＝品目・列＝伝票。伝票 1 は残り（自動・押せない）、伝票 2 以降の格を押して
 * 右の数字盤（または PC の数字・Enter＝決定・Esc＝やめる）で<b>正味 kg</b> を打つ。「確定」まで開単頁の表は変えない
 * （この窓の中の下書き）。判断は全部 `utils/slipSplit`（ここは並べるだけ）。</p>
 *
 * <p>PR-B1（大王 10-31「分两次」）: 名義の「別の方／会社」を選べる（確定で新しいタブへ切り出す）・その枚のお支払方法・
 * ゴミ代をその枚へ移す。同じお客様の枚は元の伝票と同じ支払 1 つ（大王 10-31「同一客人只能一种」）。
 * 印紙・台帳は名義ごと（同じ人は合算・別の人は別）。</p>
 */
export default function SlipSplitBoard({ base, initialPlan, applyFiveYenRounding, gomiTotal, originalPayment, header, resplit, onConfirm, onRevert, onClose }: {
  base: SlipFormItem[];
  initialPlan: SlipSplitPlan;
  applyFiveYenRounding: boolean;
  /** ゴミ代（伝票の外・既定は伝票 1）。無ければ 0 */
  gomiTotal: number;
  /** 元の伝票のお支払方法（同じお客様の枚・別の方の既定） */
  originalPayment: PaymentMethod;
  /** 見出しの伝票の情報（No・車号・客名） */
  header: string;
  /** もう分けてある（「元に戻す」を出す） */
  resplit: boolean;
  onConfirm: (plan: SlipSplitPlan) => void;
  onRevert: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [plan, setPlan] = useState(initialPlan);
  const [cell, setCell] = useState<{ row: number; part: number } | null>(null);
  const [buffer, setBuffer] = useState('');
  const [padError, setPadError] = useState<string | null>(null);

  const parts = deriveSplitParts(base, plan, applyFiveYenRounding);
  const issues = splitIssues(base, plan, parts);
  const diff = splitAmountDiff(base, parts, applyFiveYenRounding);
  const rows = base.map((it, i) => ({ it, i })).filter(r => isSubmittableItem(r.it));
  const wdRows = splitWdRows(base, plan);
  const cols = plan.parties.length;
  const filled = parts.filter(p => p.rows.length > 0).length;
  const cellState = cell ? splitCellState(base, plan, parts, cell.row, cell.part) : null;

  const pick = (row: number, part: number) => {
    setCell({ row, part });
    const cur = wholeOf(plan, row) === part ? splitRowNet(base[row]) : (movesOf(plan, row)[part - 1] ?? 0);
    setBuffer(cur > 0 ? String(cur) : '');
    setPadError(null);
  };
  const cancelCell = () => { setCell(null); setBuffer(''); setPadError(null); };
  const commit = (value: string) => {
    if (!cell || !cellState) return;
    const v = parseFloat(value) || 0;
    if (v > cellState.max + 0.005) {
      setPadError(t('slip.split.board.overMax', { max: kg(cellState.max) }));
      return;
    }
    setPlan(setSplitMove(base, plan, cell.row, cell.part, v));
    cancelCell();
  };
  const press = (key: string) => { setPadError(null); setBuffer(b => splitPadInput(b, key)); };

  // PC の鍵盤（追加 ①）: 格を選んでいる間だけ数字・Enter・Esc を数字盤へ。Esc は窓を閉じずに格だけやめる
  useEffect(() => {
    if (!cell) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); cancelCell(); return; }
      if (e.key === 'Enter') { e.preventDefault(); commit(buffer); return; }
      if (/^[0-9.]$/.test(e.key) || e.key === 'Backspace') { e.preventDefault(); press(e.key); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const issueText = (i: SplitIssue) => i.kind === 'OVER'
    ? t('slip.split.error.over')
    : i.kind === 'ROW_CAP' ? t('slip.split.error.rowCap', { part: i.part + 1 }) : t('slip.split.error.empty', { part: i.part + 1 });
  const groups = splitHolderGroups(parts, k => splitPaymentOf(plan, k, originalPayment));
  // 印紙は現金の名義にだけ書く。振込・月結・後日払いは印紙に触れない（裁定 167）
  const holderLine = t(groups.some(g => g.cash) ? 'slip.split.board.stampHead' : 'slip.split.board.ledgerHead', { groups: groups.map(g => {
    const who = { who: t(`slip.split.board.who.${g.party}` as TranslationKey), parts: g.parts.map(k => k + 1).join(t('slip.split.board.partsJoin')), total: yen(g.total) };
    return g.cash
      ? t('slip.split.board.stampGroup', { ...who, stamp: g.stamp ? t('slip.split.board.stampOnce', { amount: yen(STAMP_DUTY_AMOUNT) }) : t('slip.split.board.stampNone') })
      : t('slip.split.board.ledgerGroup', who);
  }).join(' ／ ') });
  const gomiAt = splitGomiAt(plan);
  const paymentLabel = (m: PaymentMethod) => t(PAYMENTS.find(p => p.value === m)?.label ?? 'slip.payment.cash');

  return (
    <Modal title={<span>{t('slip.split.board.title')} <span className="ml-2 text-sm font-normal text-content-secondary">{header}</span></span>}
      ariaLabel={t('slip.split.board.title')} maxWidth="max-w-[1180px]" onClose={onClose}>
      <div className="flex gap-4 p-4" data-testid="slip-split-board">
        <div className="min-w-0 flex-1 overflow-x-auto">
          {/* 🔴 列の幅も行の高さも中身で変えない（裁定 111）。自動の表だと名義の案内・支払の選択が出た瞬間に列が広がり、隣の列と弾窓が動く。
              3 枚の狭い列でも字は予約した高さの中に収める（案内・消費税の行・同じ取引＝2 行分を常に取る／ひと言の行＝省略して title）*/}
          <table className="w-full table-fixed border-separate border-spacing-x-1.5 border-spacing-y-1 text-sm">
            <thead>
              <tr>
                <th className="w-[150px] text-left text-xs font-bold text-content-secondary">{t('slip.split.col.product')}</th>
                <th className="w-[90px] text-right text-xs font-bold text-content-secondary">{t('slip.split.board.originalNet')}</th>
                {plan.parties.map((_, k) => (
                  <th key={k} className="truncate text-left text-xs font-bold" style={{ color: PART_COLORS[k] }}>
                    {t('slip.split.col.part', { n: k + 1 })}{k === 0 && <span className="ml-1 font-normal text-content-secondary">{t('slip.split.board.auto')}</span>}
                  </th>
                ))}
                <th className="w-[130px] text-right">
                  <button type="button" disabled={cols >= MAX_SPLIT_PARTS} onClick={() => setPlan(addSplitPart(plan))}
                    data-testid="slip-split-add-part"
                    className="whitespace-nowrap rounded-md border border-dashed border-blue-500 px-2 py-1 text-xs font-bold text-blue-600 hover:bg-blue-50 disabled:opacity-40">
                    {t('slip.split.board.addPart')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ it, i }) => {
                const movable = splitBaseWeight(it) > 0;
                return (
                  <tr key={i}>
                    <td className="truncate font-bold text-content">{it.productName}</td>
                    <td className="text-right tabular-nums text-content-secondary">{movable ? `${kg(splitRowNet(it))} kg` : '—'}</td>
                    {plan.parties.map((_, k) => {
                      const piece = parts[k].rows.find(r => r.source === i)?.item;
                      const st = k > 0 && movable ? splitCellState(base, plan, parts, i, k) : null;
                      const selected = cell?.row === i && cell.part === k;
                      const body = (
                        <>
                          <div className="text-base font-bold tabular-nums">{piece ? `${kg(parseFloat(piece.netWeight) || 0)} kg` : '—'}</div>
                          <div className="h-4 truncate text-[11px] leading-4 tabular-nums text-content-secondary">
                            {piece && movable && t('slip.split.board.cellDetail', {
                              gross: kg(parseFloat(piece.grossWeight) || 0), dust: kg(parseFloat(piece.dustDeduction) || 0),
                              amount: yen(parseFloat(piece.amount) || 0),
                            })}
                            {piece && !movable && yen(parseFloat(piece.amount) || 0)}
                          </div>
                        </>
                      );
                      if (!st) {
                        return <td key={k} className="rounded-md bg-surface-muted px-2 py-1" data-testid={`slip-split-cell-${i}-${k}`}>{body}</td>;
                      }
                      const disabled = st.full || st.lockedBy != null;
                      return (
                        <td key={k} className="p-0">
                          <button type="button" disabled={disabled} onClick={() => pick(i, k)} data-testid={`slip-split-cell-${i}-${k}`}
                            title={st.lockedBy != null ? t('slip.split.board.lockedBy', { n: st.lockedBy + 1 }) : st.full ? t('slip.split.rowCapCell', { n: ROWS_PER_SLIP }) : undefined}
                            className="w-full rounded-md border-2 px-2 py-1 text-left disabled:cursor-not-allowed disabled:opacity-40"
                            style={{ borderColor: selected ? PART_COLORS[k] : 'transparent', background: selected ? `${PART_COLORS[k]}14` : 'var(--color-surface-muted, #f5f5f7)' }}>
                            {body}
                          </button>
                        </td>
                      );
                    })}
                    <td />
                  </tr>
                );
              })}
              {wdRows.map(w => (
                <tr key={`wd-${w.row}`} data-testid={`slip-split-wd-${w.row}`}>
                  <td className="text-xs text-content-secondary" colSpan={2}>{t('slip.split.board.wdRow', { name: base[w.row].productName, kg: kg(w.kg) })}</td>
                  {plan.parties.map((_, k) => {
                    const has = parts[k].rows.some(r => r.source === w.row);
                    return (
                      <td key={k} className="h-7 px-2 text-xs">
                        {w.at === k
                          ? <span className="font-bold text-content">−{kg(w.kg)} kg</span>
                          : has && wholeOf(plan, w.row) == null && (
                            <button type="button" onClick={() => setPlan(setSplitWdAt(plan, w.row, k))}
                              className="rounded border border-line px-1.5 py-0.5 text-xs text-blue-600 hover:border-blue-400">
                              {t('slip.split.board.moveHere')}
                            </button>
                          )}
                      </td>
                    );
                  })}
                  <td />
                </tr>
              ))}
              {gomiTotal > 0 && (
                <tr data-testid="slip-split-gomi">
                  <td className="text-xs text-content-secondary" colSpan={2}>{t('slip.split.board.gomi')}</td>
                  {plan.parties.map((_, k) => (
                    <td key={k} className="h-7 truncate px-2 text-xs" data-testid={`slip-split-gomi-${k}`}>
                      {gomiAt === k
                        ? <><span className="font-bold">−{yen(gomiTotal)}</span> <span className="text-content-secondary">{t('slip.split.board.gomiHere')}</span></>
                        : (k === 0 || plan.parties[k] !== 'SAME') && (
                          <button type="button" onClick={() => setPlan(setSplitGomiAt(plan, k))}
                            className="rounded border border-line px-1.5 py-0.5 text-xs text-blue-600 hover:border-blue-400">
                            {t('slip.split.board.moveHere')}
                          </button>
                        )}
                    </td>
                  ))}
                  <td />
                </tr>
              )}
              <tr className="border-t border-line">
                <td className="pt-2 font-bold" colSpan={2}>{t('slip.split.subtotal')}</td>
                {parts.map((p, k) => (
                  <td key={k} className="px-2 pt-2" data-testid={`slip-split-total-${k}`}>
                    <div className="text-base font-bold tabular-nums" style={{ color: PART_COLORS[k] }}>{yen(p.amount)}</div>
                    <div className={`line-clamp-2 h-8 text-[11px] leading-4 tabular-nums ${p.rows.length > ROWS_PER_SLIP ? 'font-bold text-red-600' : 'text-content-secondary'}`}>
                      {t('slip.split.board.totalDetail', { tax: yen(calcTax(p.amount)), rows: p.rows.length, cap: ROWS_PER_SLIP })}
                    </div>
                  </td>
                ))}
                <td />
              </tr>
              <tr>
                <td className="pt-1 text-xs text-content-secondary" colSpan={2}>{t('slip.split.board.party')}</td>
                {plan.parties.map((party, k) => (
                  <td key={k} className="px-2 pt-1" data-testid={`slip-split-party-${k}`}>
                    <div className="flex gap-0.5 text-[11px]">
                      {(k === 0 ? (['SAME'] as SplitParty[]) : PARTIES).map(p => (
                        <button key={p} type="button" disabled={k === 0} aria-pressed={party === p}
                          onClick={() => setPlan(setSplitParty(plan, k, p))} data-testid={`slip-split-party-${k}-${p}`}
                          title={t(PARTY_LABEL[p])}
                          className={`min-w-0 flex-auto truncate rounded border px-0.5 py-0.5 ${party === p ? 'border-blue-600 bg-blue-50 font-bold text-blue-700' : 'border-line text-content-secondary hover:border-blue-400'}`}>
                          {t(PARTY_LABEL[p])}
                        </button>
                      ))}
                    </div>
                    <div className="mt-0.5 line-clamp-2 h-8 text-[11px] leading-4 text-content-secondary" data-testid={`slip-split-party-hint-${k}`}>{t(`slip.split.board.partyHint.${party}` as TranslationKey)}</div>
                  </td>
                ))}
                <td />
              </tr>
              <tr>
                <td className="pt-1 text-xs text-content-secondary" colSpan={2}>{t('slip.split.board.payment')}</td>
                {plan.parties.map((party, k) => (
                  <td key={k} className="h-9 px-2 pt-1 text-[11px]" data-testid={`slip-split-payment-${k}`}>
                    {k === 0 || party === 'SAME'
                      ? <span className="line-clamp-2 h-7 leading-[14px] text-content-secondary" data-testid={`slip-split-payment-text-${k}`}>{k === 0 ? paymentLabel(originalPayment) : t('slip.split.board.paymentSame')}</span>
                      : (
                        <SelectField value={splitPaymentOf(plan, k, originalPayment)} onChange={e => setPlan(setSplitPayment(plan, k, e.target.value as PaymentMethod))}
                          aria-label={t('slip.split.board.payment')} data-testid={`slip-split-payment-select-${k}`}
                          className="h-7 rounded border border-line bg-surface-card px-1 text-xs">
                          {PAYMENTS.map(p => <option key={p.value} value={p.value}>{t(p.label)}</option>)}
                        </SelectField>
                      )}
                  </td>
                ))}
                <td />
              </tr>
            </tbody>
          </table>
          <div className="mt-3 space-y-1 rounded-md bg-surface-muted px-3 py-2 text-sm">
            <div className={diff === 0 ? 'text-green-700' : 'text-orange-600'} data-testid="slip-split-diff">
              {diff === 0 ? t('slip.split.board.checkOk') : t('slip.split.amountDiff', { diff: Math.abs(diff) })}
            </div>
            {/* 2 行分を常に取る（最大 3 枚＝3 名義で 2 行。裁定 111: 支払を切り替えて字が減っても分け台が跳ねない） */}
            <div className="min-h-10 text-content-secondary" data-testid="slip-split-stamp">{holderLine}</div>
          </div>
        </div>

        {/* 数字盤（格を選んでいる間だけ押せる・外寸は常に同じ＝裁定 111） */}
        <div className="w-[260px] shrink-0" data-testid="slip-split-pad">
          <div className="mb-2 h-[72px] rounded-md border border-line px-3 py-2">
            <div className="text-xs text-content-secondary">
              {cell ? t('slip.split.board.padTarget', { name: base[cell.row].productName, n: cell.part + 1, max: kg(cellState?.max ?? 0) }) : t('slip.split.board.padHint')}
            </div>
            <div className="text-right text-2xl font-bold tabular-nums" data-testid="slip-split-pad-value">{buffer || (cell ? '0' : '')}<span className="ml-1 text-sm">kg</span></div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '.', 'Backspace'].map(k => (
              <button key={k} type="button" disabled={!cell} onClick={() => press(k)}
                className="h-12 rounded-md border border-line text-lg font-bold hover:bg-surface-muted disabled:opacity-40">
                {k === 'Backspace' ? '←' : k}
              </button>
            ))}
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            <button type="button" disabled={!cell} onClick={() => setBuffer(String(cellState?.max ?? 0))}
              className="h-10 rounded-md border border-line text-sm font-bold disabled:opacity-40">{t('slip.split.board.all')}</button>
            <button type="button" disabled={!cell} onClick={() => commit('0')}
              className="h-10 rounded-md border border-line text-sm font-bold disabled:opacity-40">{t('slip.split.board.zero')}</button>
            <button type="button" disabled={!cell} onClick={cancelCell}
              className="h-10 rounded-md border border-line text-sm disabled:opacity-40">{t('slip.split.board.padCancel')}</button>
            <button type="button" disabled={!cell} onClick={() => commit(buffer)} data-testid="slip-split-pad-ok"
              className="h-10 rounded-md bg-[#0071e3] text-sm font-bold text-white disabled:opacity-40">{t('slip.split.board.padOk')}</button>
          </div>
          <div className="mt-1 h-5 text-xs font-bold text-red-600" role="alert">{padError}</div>
          {/* 移す行を丸ごと 1 枚目へ戻す近道 */}
          <button type="button" disabled={!cell} onClick={() => { if (cell) { setPlan(moveWholeRow(plan, cell.row, 0)); cancelCell(); } }}
            className="mt-1 h-9 w-full rounded-md border border-line text-xs disabled:opacity-40">{t('slip.split.board.backToFirst')}</button>
        </div>
      </div>

      <div className="flex items-center gap-3 border-t border-line px-4 py-3">
        {resplit && (
          <button type="button" onClick={onRevert} data-testid="slip-split-revert"
            className="rounded-md border border-line px-3 py-2 text-sm">{t('slip.split.board.revert')}</button>
        )}
        <div className={`min-w-0 flex-1 truncate text-sm font-bold ${issues[0]?.kind === 'EMPTY' ? 'text-content-secondary' : 'text-red-600'}`} data-testid="slip-split-issue">{issues[0] ? issueText(issues[0]) : ''}</div>
        <button type="button" onClick={onClose} className="rounded-md border border-line px-4 py-2 text-sm">{t('slip.split.board.cancel')}</button>
        <button type="button" disabled={issues.length > 0} onClick={() => onConfirm(plan)} data-testid="slip-split-confirm"
          className="rounded-md bg-[#0071e3] px-5 py-2 text-sm font-bold text-white disabled:opacity-40">
          {t('slip.split.board.confirm', { n: filled })}
        </button>
      </div>
    </Modal>
  );
}
