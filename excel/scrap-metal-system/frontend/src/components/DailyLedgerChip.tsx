import { useCallback, useEffect, useState } from 'react';
import { useHoverPopover } from '../hooks/useHoverPopover';
import { Link } from 'react-router-dom';
import type { SlipTabState } from '../types';
import { cashApi } from '../api/cashManagement';
import { useI18n } from '../i18n/useI18n';
import { jstToday } from '../utils/transitionalDeduction';
import { keepIfSame } from '../utils/sameContent';
import OrderShortcutCaps from './OrderShortcutCaps';
import {
  MASKED_AMOUNT, ledgerConfirmedSignature, summarizeDailyTotals, yen, type DailyLedgerSummary,
} from '../utils/dailyLedgerChip';

/** 取り直す間隔。記入した直後は signature の変化で即座に取り直すので、これは他の端末の記入を拾う分 */
const REFRESH_MS = 60_000;

/**
 * 開単頁のタブバー右の「本日の出納帳 N 件 ¥ ･･･」（Q-20260927-04・大王 09-27 問答卡）。
 *
 * <p>🔴 <b>金額はふだん隠す</b>（客が柜台越しに見ない）。マウスを乗せる・キーで焦点を当てる・
 * 指で押すと金額と内訳（現金・振込/月結・件数）を出す。件数は隠さない。</p>
 * <p>取れなかったとき（断網・権限）は「—」—— 0 と出すと「今日はまだ 1 件も無い」と読まれる。</p>
 */
export default function DailyLedgerChip({ tabs }: { tabs: readonly SlipTabState[] }) {
  const { t } = useI18n();
  const [summary, setSummary] = useState<DailyLedgerSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const { open, rootProps, faceProps } = useHoverPopover();
  const signature = ledgerConfirmedSignature(tabs);
  const today = jstToday();

  const load = useCallback(async () => {
    try {
      const day = jstToday();
      const res = await cashApi.getLedgerDailyTotals(day, day);
      const next = summarizeDailyTotals(res.data ?? []);
      setSummary(prev => keepIfSame(prev, next));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load, signature]);
  useEffect(() => {
    const timer = setInterval(() => { void load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const unavailable = failed || summary == null;
  return (
    // 乗せている間だけ出す（内訳の札へ指を動かしても閉じない）ため、外枠で出入りを見る。
    // 開閉の挙動（クリック＝固定・離れても猶予・Esc／外側で閉じる）は useHoverPopover に寄せてある。
    // 鍵盤・指は中の button（焦点・押下）で同じことができる
    <div
      className="daily-ledger-chip"
      role="group"
      aria-label={t('ui.tab.dailyLedger')}
      {...rootProps}
    >
      <button
        type="button"
        className="daily-ledger-chip__face"
        data-testid="daily-ledger-chip"
        {...faceProps}
      >
        <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 3.5h9.5L16 6v10.5H4z" /><path d="M7 8h6M7 11h6M7 14h3.5" /></svg>
        <span className="daily-ledger-chip__label order-tool__label">{t('ui.tab.dailyLedger')}</span>
        {unavailable ? <b>—</b> : <>
          <b className="daily-ledger-chip__count">{t('ui.tab.dailyLedgerCount', { count: String(summary.count) })}</b>
          {/* 幅は伏せ字でも金額でも同じ（11ch 固定）。開いた瞬間に右の釦が押し出されない（最高指示 111） */}
          <b className="daily-ledger-chip__amount" data-testid="daily-ledger-amount">{open ? yen(summary.total) : MASKED_AMOUNT}</b>
        </>}
        <OrderShortcutCaps action="dailyLedger" />
      </button>
      {open && !unavailable && (
        <div className="daily-ledger-chip__pop">
          <div><span>{t('ui.tab.dailyLedgerCash')}</span><span>{yen(summary.cash)}</span></div>
          <div><span>{t('ui.tab.dailyLedgerNonCash')}</span><span>{yen(summary.nonCash)}</span></div>
          <div><span>{t('ui.tab.dailyLedgerCountLabel')}</span><span>{t('ui.tab.dailyLedgerCount', { count: String(summary.count) })}</span></div>
          <Link to={`/ledger?date=${today}`}>{t('ui.tab.dailyLedgerOpen')}</Link>
        </div>
      )}
    </div>
  );
}
