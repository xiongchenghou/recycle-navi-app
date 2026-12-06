import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { payLaterApi } from '../api/payLater';
import { useI18n } from '../i18n/useI18n';
import { shouldShowPayLaterBanner, type PayLaterSummary } from '../utils/payLater';

/**
 * 首頁・出納帳の上に出す「今日期日 N 件・期限切れ N 件 → 未払い一覧」（草稿 ③・大王 2026-09-27）。
 * <b>どちらも 0 なら出さない</b>（常駐の「0 件」は有る日の重さを消す）。読み込めないときも出さない ——
 * ここは催促の帯で、未払いの正本は一覧のほう。お客様へは通知しない（0 窓の判断）。
 */
export default function PayLaterBanner({ className = '', summary: given }: {
  className?: string;
  /** 親が読んで渡す（首頁＝等齐して一度に画く）。`undefined` のときだけ自分で読む */
  summary?: PayLaterSummary | null;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [own, setOwn] = useState<PayLaterSummary | null>(null);
  const summary = given === undefined ? own : given;

  useEffect(() => {
    if (given !== undefined) return undefined;
    let alive = true;
    payLaterApi.summary()
      .then((res) => { if (alive) setOwn(res.data); })
      .catch(() => { /* 帯は出さない（一覧は別に開ける） */ });
    return () => { alive = false; };
  }, [given === undefined]); // eslint-disable-line react-hooks/exhaustive-deps -- 自分で読むかどうかだけで決まる

  if (!shouldShowPayLaterBanner(summary)) return null;
  const s = summary!;
  return (
    <button
      type="button"
      onClick={() => navigate('/pay-later')}
      data-testid="pay-later-banner"
      className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border accent-amber-border accent-amber-bg px-4 py-2.5 text-left text-sm max-md:min-h-touch ${className}`}
    >
      <span className="font-bold text-content">{t('payLater.banner.label')}</span>
      {s.dueToday > 0 && <span className="font-bold accent-amber">{t('payLater.banner.dueToday', { count: s.dueToday })}</span>}
      {s.overdue > 0 && <span className="font-bold accent-red">{t('payLater.banner.overdue', { count: s.overdue })}</span>}
      <span className="ml-auto font-bold accent-blue">{t('payLater.banner.link')}</span>
    </button>
  );
}
