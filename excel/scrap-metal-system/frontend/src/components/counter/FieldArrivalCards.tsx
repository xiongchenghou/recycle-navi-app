import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { useFieldArrivalStore } from '../../stores/useFieldArrivalStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { playArrivalChime } from '../../utils/arrivalChime';
import { jumpToIpadTab } from '../../utils/ipadJumpNavigate';
import { samePlateToastLine } from '../../utils/fieldSamePlate';
import { fieldClock } from '../../utils/fieldLaunch';

/**
 * 外場から来場が届いた札（大王 2026-10-12）。承認済みの「署名が届きました」の札と同じ作法 ——
 * <b>Layout に 1 つだけ</b>・右上・勝手に消えない・焦点を奪わない・勝手に跳ばない・届いたら「チン」と 1 回。
 * タブは裏に足されるだけで、切り替わるのは人が「開く」を押したときだけ。
 */
export default function FieldArrivalCards() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const cards = useFieldArrivalStore((s) => s.cards);
  const deleted = useFieldArrivalStore((s) => s.deleted);
  const plateNotices = useFieldArrivalStore((s) => s.plateNotices);
  const activeTabId = useSlipTabStore((s) => s.activeTabId);
  const tabIds = useSlipTabStore((s) => s.tabs.map((x) => x.id).join('|'));
  const tabs = useSlipTabStore((s) => s.tabs);

  // 自分でそのタブを開いた／閉じた札は自然に下ろす
  const visible = cards.filter((c) => c.tabId !== activeTabId && tabIds.split('|').includes(c.tabId));
  useEffect(() => {
    cards.filter((c) => !visible.includes(c))
      .forEach((c) => useFieldArrivalStore.getState().dismiss(c.workId));
  });

  // 新しい札が増えたときだけ鳴らす。鳴らせなくても黙って済ませる（署名の札と違い、札自体が目印）
  const chimed = useRef(0);
  useEffect(() => {
    if (cards.length > chimed.current) playArrivalChime();
    chimed.current = cards.length;
  }, [cards.length]);

  if (visible.length === 0 && deleted.length === 0 && plateNotices.length === 0) return null;
  // 同じ車番で今日もう印刷した伝票があれば札に 1 行（大王 10-20・読めるまでは出ない）
  const samePlate = new Map(visible.map((c) => [c.workId, samePlateToastLine(tabs.find((x) => x.id === c.tabId), t)]));

  return (
    <div
      role="region"
      aria-label={t('fieldArrival.region')}
      aria-live="polite"
      className="field-arrival-cards fixed right-4 top-14 z-[70] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2"
      data-testid="field-arrival-cards"
    >
      {/* 外場で消された来場（PC が手を入れていないタブは閉じた）: 青い一行・誰が・いつ・× で消える（D 草稿 v5 ③）。浮き層なので下を動かさない */}
      {deleted.map((d) => d.kept ? (
        // PC から回した来場を外場が外した: 伝票は PC に残る・そのまま印刷できる（橙・OK まで残る・D 草稿 7ZMZzo P6）
        <div key={`del:${d.workId}`} data-testid="field-handover-removed-notice"
          className="rounded-xl border border-[#b25000]/40 border-l-4 border-l-[#b25000] bg-surface-card px-3 py-2 text-sm shadow-lg">
          <p className="font-bold text-content">{t('fieldHandover.removedTitle')}</p>
          <p className="mt-0.5 text-content-secondary">
            {d.plateNo ? t('fieldHandover.removedBody', { plate: d.plateNo }) : t('fieldHandover.removedBodyNoPlate')}
            <span className="tabular-nums">（{fieldClock(d.at)}{d.by ? `・${d.by}` : ''}）</span>
          </p>
          <div className="mt-1.5 flex justify-end">
            <button type="button" data-testid="field-handover-removed-ok"
              className="h-8 rounded-full border border-line px-4 text-sm font-bold text-content hover:bg-surface-hover max-md:min-h-touch"
              onClick={() => useFieldArrivalStore.getState().dismissDeleted(d.workId)}>OK</button>
          </div>
        </div>
      ) : (
        <div key={`del:${d.workId}`} data-testid="field-deleted-notice"
          className="flex items-center gap-2 rounded-xl border border-[#0071e3]/40 bg-[#e8f1fc] px-3 py-2 text-sm font-bold text-[#0a3d7a] shadow-lg">
          <span className="min-w-0 flex-1 break-words">
            {d.plateNo ? t('fieldArrival.deletedTitle', { plate: d.plateNo }) : t('fieldArrival.deletedTitleNoPlate')}
            <span className="tabular-nums font-medium">（{fieldClock(d.at)}{d.by ? `・${d.by}` : ''}）</span>
          </span>
          <button type="button" aria-label={t('fieldArrival.deletedDismiss')} data-testid="field-deleted-dismiss"
            className="h-8 w-8 shrink-0 rounded-lg text-base text-[#0a3d7a] hover:bg-white/60 max-md:min-h-touch max-md:min-w-touch"
            onClick={() => useFieldArrivalStore.getState().dismissDeleted(d.workId)}>×</button>
        </div>
      ))}
      {/* 外場が車番を直した（大王 11-01 ①）: 橙の一行・押せば消える。浮き層なので下を動かさない（裁定 111） */}
      {plateNotices.map((n) => (
        <button key={`plate:${n.workId}`} type="button" data-testid="field-plate-notice"
          className="w-full rounded-xl border border-[#b25000]/40 border-l-4 border-l-[#b25000] bg-[#fff4e5] px-3 py-2 text-left text-sm font-bold text-[#7a3a00] shadow-lg hover:bg-[#ffebcc] max-md:min-h-touch"
          onClick={() => useFieldArrivalStore.getState().dismissPlateNotice(n.workId)}>
          {t(n.kind === 'pcKept' ? 'fieldPlate.changedPcKept' : 'fieldPlate.changedCustomerKept', { from: n.from, to: n.to })}
        </button>
      ))}
      {visible.map((c) => (
        <div
          key={c.workId}
          className="rounded-xl border border-emerald-300 bg-surface-card p-3 shadow-lg dark:border-emerald-700"
          data-testid="field-arrival-card"
        >
          <p className="flex items-start gap-2 font-bold text-content">
            <span aria-hidden="true" className="text-emerald-600 dark:text-emerald-400">●</span>
            <span className="min-w-0 break-words">
              {c.plateNo ? t('fieldArrival.title', { plate: c.plateNo }) : t('fieldArrival.titleNoPlate')}
            </span>
          </p>
          {samePlate.get(c.workId) && <p className="mt-1 text-sm font-bold text-[#7a5a00]" data-same-plate-toast>{samePlate.get(c.workId)}</p>}
          <p className="mt-1 text-sm text-content-secondary">{t('fieldArrival.body')}</p>
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              className="rounded-lg px-3 py-1.5 text-sm text-content-secondary hover:bg-surface-hover max-md:min-h-touch"
              onClick={() => useFieldArrivalStore.getState().dismiss(c.workId)}
            >
              {t('fieldArrival.later')}
            </button>
            <button
              type="button"
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-emerald-700 max-md:min-h-touch"
              data-testid="field-arrival-open"
              onClick={() => {
                useFieldArrivalStore.getState().dismiss(c.workId);
                jumpToIpadTab({ tabKey: c.tabId, focusCollect: false }, navigate, pathname);
              }}
            >
              {t('fieldArrival.open')}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
