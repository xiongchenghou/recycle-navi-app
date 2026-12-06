import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { HomeSummary } from '../../api/statistics';
import { useI18n } from '../../i18n/useI18n';
import { Modal } from '../ui';
import { HOME_CHECKS, HOME_CHECK_NAME, weekCompare, type AttentionItem, type HomeAttention } from '../../utils/homeAttention';

/**
 * ホーム上段の 3 つの答え（首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv）: 今日どうか・今月どうか・要対応はあるか。
 *
 * 🔴 3 つの枠は高さ固定（裁定 111）: 読込中・失敗・件数の増減で下の「詳しく」を押し下げない。
 * 要対応は 3 行まで、残りは「ほか N 件」で一覧を開く。読めない項目は名前で言い、「なし」と言わない。
 */

const yen = (n: number, locale: string) => `${n < 0 ? '-' : ''}¥${Math.abs(Math.round(n)).toLocaleString(locale)}`;
const VISIBLE_ROWS = 3;

// 手機 1 列（今日 166・今月 130・要対応 278＝D 草稿で 375×667 に収まる高さ）、広い画面は 3 列で揃える
const BOX = 'system-panel flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface-card px-4 py-3';
const H_DAY = 'h-[166px] lg:h-[278px]';
const H_MONTH = 'h-[130px] lg:h-[278px]';
const H_ATT = 'h-[278px]';

function Bone({ w, h = 14 }: { w: string; h?: number }) {
  return <span aria-hidden="true" className="mt-1.5 block animate-pulse rounded-md bg-surface-alt" style={{ width: w, height: h }} />;
}

function Head({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex min-h-[22px] items-center justify-between gap-2 text-sm font-semibold text-content-secondary">
      <span>{children}</span>{right}
    </div>
  );
}

function pctText(pct: number) {
  return `${pct >= 0 ? '↑ +' : '↓ '}${pct.toFixed(1)}%`;
}

function DayCard({ home, loading, failed, onRetry }: { home: HomeSummary | null; loading: boolean; failed: boolean; onRetry: () => void }) {
  const { t, locale } = useI18n();
  const d = home?.day;
  const title = d?.yesterday ? t('home.day.yesterday') : t('home.day.today');
  if (loading) return <section data-testid="home-day" className={`${BOX} ${H_DAY}`}><Head>{t('home.day.today')}</Head><Bone w="70%" h={30} /><Bone w="50%" /><Bone w="80%" /><Bone w="60%" /></section>;
  if (failed || !d) {
    return (
      <section data-testid="home-day" className={`${BOX} ${H_DAY}`}>
        <Head>{title}</Head>
        <div className="mt-0.5 text-3xl font-bold">—</div>
        <p className="mt-1.5 text-sm text-content-secondary">{t('home.loadFailed')}</p>
        <div className="mt-auto"><button type="button" onClick={onRetry} className="system-action min-h-9 rounded-lg border border-line bg-surface-card px-3 text-sm hover:bg-surface-hover">{t('home.retry')}</button></div>
      </section>
    );
  }
  const cmp = weekCompare(d.purchaseAmount, d.comparePurchaseAmount);
  const cmpDate = new Date(`${d.compareDate}T00:00:00`);
  const weekday = cmpDate.toLocaleDateString(locale, { weekday: 'short' });
  const cmpLabel = d.fullDay ? t('home.day.cmpFullDay', { weekday }) : t('home.day.cmpSameTime', { weekday });
  const cc = home?.cashClose;
  const empty = d.purchaseCount === 0 && d.saleCount === 0;
  return (
    <section data-testid="home-day" className={`${BOX} ${H_DAY}`}>
      <Head>{title}</Head>
      <div className="mt-0.5 text-[30px] font-bold leading-tight tracking-tight tabular-nums text-content-heading">{yen(d.purchaseAmount, locale)}</div>
      <div className="text-sm tabular-nums text-content">
        {t('home.day.line', { count: d.purchaseCount, kg: d.purchaseWeight == null ? '—' : Math.round(d.purchaseWeight).toLocaleString(locale), sale: yen(d.saleAmount, locale) })}
      </div>
      <div className="text-sm text-content-secondary">
        {cmp ? <>{cmpLabel} <b className="text-content">{pctText(cmp.pct)}</b></> : t('home.day.noCompare')}
      </div>
      <div className="mt-auto text-sm">
        {empty && !d.yesterday && <span className="block text-content-secondary">{t('home.day.empty')}</span>}
        <CashCloseLine cc={cc ?? null} />
      </div>
    </section>
  );
}

function CashCloseLine({ cc }: { cc: HomeSummary['cashClose'] }) {
  const { t, locale } = useI18n();
  if (!cc) return <span className="text-content-secondary">{t('home.cash.unknown')}</span>;
  const label = cc.today ? t('home.cash.today') : t('home.cash.yesterday');
  if (!cc.closed) return <span>{label} <span className="text-content-secondary">{t('home.cash.notClosed')}</span></span>;
  const diff = cc.difference ?? 0;
  return diff === 0
    ? <span>{label} <span className="font-semibold accent-green">{t('home.cash.ok')}</span></span>
    : <span>{label} <span className="font-semibold accent-red">{t('home.cash.diff', { amount: (diff > 0 ? '+' : '−') + yen(Math.abs(diff), locale) })}</span></span>;
}

function MonthCard({ home, loading, failed }: { home: HomeSummary | null; loading: boolean; failed: boolean }) {
  const { t, locale } = useI18n();
  const m = home?.month;
  const head = m ? t('home.month.title', { day: m.dayOfMonth }) : t('home.month.titleBare');
  if (loading) return <section data-testid="home-month" className={`${BOX} ${H_MONTH}`}><Head>{t('home.month.titleBare')}</Head><Bone w="60%" h={24} /><Bone w="100%" h={8} /><Bone w="70%" /></section>;
  if (failed || !m) return <section data-testid="home-month" className={`${BOX} ${H_MONTH}`}><Head>{head}</Head><div className="mt-0.5 text-[22px] font-bold">—</div><p className="mt-1.5 text-sm text-content-secondary">{t('home.loadFailed')}</p></section>;
  const target = m.target != null && m.target > 0 ? m.target : null;
  const rate = target ? (m.purchaseAmount / target) * 100 : null;
  const elapsed = (m.dayOfMonth / m.daysInMonth) * 100;
  const cmp = weekCompare(m.purchaseAmount, m.lastMonthPurchaseAmount);
  return (
    <section data-testid="home-month" className={`${BOX} ${H_MONTH}`}>
      <Head right={rate != null ? <span className="text-sm font-normal tabular-nums text-content">{t('home.month.rate', { rate: rate.toFixed(0) })}</span> : undefined}>{head}</Head>
      <div className="mt-0.5 text-[22px] font-bold leading-tight tabular-nums text-content-heading">{yen(m.purchaseAmount, locale)}</div>
      {rate != null && (
        <div role="img" aria-label={t('home.month.barLabel', { target: yen(target!, locale), rate: rate.toFixed(0), elapsed: elapsed.toFixed(0) })}
          className="relative mb-1 mt-1.5 h-2 rounded bg-surface-alt">
          <i className="absolute inset-y-0 left-0 rounded bg-blue-600" style={{ width: `${Math.min(rate, 100)}%` }} />
          <u className="absolute -bottom-[3px] -top-[3px] w-0.5 bg-content-heading" style={{ left: `${elapsed}%` }} />
        </div>
      )}
      <div className="mt-auto text-sm text-content-secondary">
        {cmp ? <>{t('home.month.cmp')} <b className="text-content">{pctText(cmp.pct)}</b></> : t('home.month.noCompare')}
        {' ・ '}{rate != null ? t('home.month.lineHint') : t('home.month.noTarget')}
      </div>
    </section>
  );
}

const DOT: Record<AttentionItem['level'], string> = { red: 'bg-[#c20013]', amber: 'bg-amber-600', info: 'bg-blue-600' };

function Row({ item, onOpen }: { item: AttentionItem; onOpen: (to: string) => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={() => onOpen(item.to)} data-testid={`home-att-${item.check}`}
      className="system-action grid h-[62px] w-full grid-cols-[8px_minmax(0,1fr)_auto] items-center gap-2 border-t border-line text-left hover:bg-surface-hover">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${DOT[item.level]}`} />
      <span className="min-w-0">
        <b className="block text-sm leading-tight text-content">{t(item.titleKey, item.params)}</b>
        {item.subKey && <small className="block text-xs leading-tight text-content-secondary">{t(item.subKey, item.params)}</small>}
      </span>
      <em className="text-right text-sm font-bold not-italic tabular-nums">{t(item.valueKey, item.params)}</em>
    </button>
  );
}

function Pill({ tone, children }: { tone: 'red' | 'amber' | 'green' | 'gray'; children: React.ReactNode }) {
  const c = { red: 'accent-red-bg accent-red', amber: 'accent-amber-bg accent-amber', green: 'accent-green-bg accent-green', gray: 'bg-surface-alt text-content-secondary' }[tone];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-px text-sm font-bold ${c}`}>{children}</span>;
}

function AttentionCard({ att, loading, asOfText, onOpen, onRetry, retrying, onDismissAlerts }: {
  att: HomeAttention | null; loading: boolean; asOfText: string;
  onOpen: (to: string) => void; onRetry: () => void; retrying: boolean; onDismissAlerts: () => void;
}) {
  const { t, locale } = useI18n();
  const [sheet, setSheet] = useState(false);
  if (loading || !att) {
    return <section data-testid="home-attention" className={`${BOX} ${H_ATT}`}><Head right={<Pill tone="gray">{t('home.att.checking')}</Pill>}>{t('home.att.title')}</Head><Bone w="100%" h={44} /><Bone w="100%" h={44} /><Bone w="100%" h={44} /></section>;
  }
  const names = att.unread.map(c => t(HOME_CHECK_NAME[c])).join(locale === 'ja-JP' ? '・' : ' · ');
  const allUnread = att.checked === 0;
  const unreadRow = att.unread.length > 0 && !allUnread ? (
    <button type="button" onClick={onRetry} disabled={retrying} data-testid="home-att-unread"
      className="system-action grid h-[62px] w-full grid-cols-[8px_minmax(0,1fr)_auto] items-center gap-2 border-t border-line text-left hover:bg-surface-hover disabled:opacity-60">
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-600" />
      <span className="min-w-0">
        <b className="block text-sm leading-tight text-content">{t('home.att.unreadTitle', { names })}</b>
        <small className="block text-xs leading-tight text-content-secondary">{t('home.att.unreadSub')}</small>
      </span>
      <em className="text-right text-sm font-bold not-italic text-blue-600 dark:text-blue-400">{retrying ? t('home.att.retrying') : t('home.retry')}</em>
    </button>
  ) : null;
  const rows: React.ReactNode[] = [];
  if (unreadRow) rows.push(<div key="unread">{unreadRow}</div>);
  att.items.forEach((it, i) => rows.push(<Row key={`${it.check}-${i}`} item={it} onOpen={onOpen} />));
  const shown = rows.slice(0, VISIBLE_ROWS);
  const rest = rows.length - shown.length;
  const hasAlerts = att.items.some(i => i.check === 'alerts');

  const pill = allUnread ? <Pill tone="amber">{t('home.att.cannotCheck')}</Pill>
    : att.unread.length > 0 ? <Pill tone="amber">{t('home.att.partial', { checked: att.checked, total: HOME_CHECKS.length })}</Pill>
    : att.tone === 'red' ? <Pill tone="red">{t('home.value.count', { count: att.count })}</Pill>
    : att.tone === 'amber' ? <Pill tone="amber">{t('home.value.count', { count: att.count })}</Pill>
    : <Pill tone="green">{t('home.att.none')}</Pill>;

  let body: React.ReactNode;
  if (allUnread) {
    body = (
      <>
        <p className="mt-1.5 text-sm">{t('home.att.allFailed')} <b>{t('home.att.notMeaningNone')}</b></p>
        <div className="mt-2.5"><button type="button" onClick={onRetry} disabled={retrying} className="system-action min-h-9 rounded-lg border border-line bg-surface-card px-3 text-sm hover:bg-surface-hover disabled:opacity-60">{retrying ? t('home.att.retrying') : t('home.retry')}</button></div>
      </>
    );
  } else if (rows.length === 0) {
    body = (
      <>
        <p className="mt-1.5 text-sm text-content-secondary">{t('home.att.allChecked', { total: HOME_CHECKS.length, time: asOfText })}</p>
        <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          {HOME_CHECKS.map(c => <span key={c}><span className="accent-green">✓</span> {t(HOME_CHECK_NAME[c])}</span>)}
        </div>
      </>
    );
  } else {
    body = <div className="mt-1.5 grid auto-rows-[62px]">{shown}</div>;
  }

  return (
    <section data-testid="home-attention" className={`${BOX} ${H_ATT}`}>
      <Head right={pill}>{t('home.att.title')}</Head>
      {body}
      <div className="mt-auto">
        {rest > 0 && (
          <button type="button" onClick={() => setSheet(true)} data-testid="home-att-more"
            className="system-action min-h-9 text-left text-sm font-semibold text-blue-600 dark:text-blue-400">
            {t('home.att.more', { count: rest })}
          </button>
        )}
        {/* 一覧を開かなくても既読にできる（全部が枠に収まって「すべて見る」が出ないとき） */}
        {rest === 0 && hasAlerts && (
          <button type="button" onClick={() => { onDismissAlerts(); }} data-testid="home-att-dismiss"
            className="system-action min-h-9 text-left text-sm font-semibold text-blue-600 dark:text-blue-400">
            {t('home.att.dismissAlerts')}
          </button>
        )}
        {rest === 0 && !hasAlerts && rows.length > 0 && att.unread.length === 0 && (
          <span className="text-xs text-content-secondary">{t('home.att.checkedLine', { checked: att.checked, total: HOME_CHECKS.length, time: asOfText })}</span>
        )}
      </div>
      {sheet && (
        <Modal title={t('home.att.sheetTitle')} onClose={() => setSheet(false)} closeLabel={t('common.close')} mobileFull>
          <div data-testid="home-att-sheet" className="px-4 pb-4">
            {unreadRow}
            {att.items.map((it, i) => <Row key={`${it.check}-${i}`} item={it} onOpen={to => { setSheet(false); onOpen(to); }} />)}
            {hasAlerts && (
              <button type="button" onClick={() => { onDismissAlerts(); }} className="system-action mt-2 min-h-9 text-sm font-semibold text-blue-600 dark:text-blue-400">
                {t('home.att.dismissAlerts')}
              </button>
            )}
            <p className="mt-3 text-xs text-content-secondary">{t('home.att.checkedLine', { checked: att.checked, total: HOME_CHECKS.length, time: asOfText })}</p>
          </div>
        </Modal>
      )}
    </section>
  );
}

export default function HomeTopBlocks({ home, homeLoading, homeFailed, attention, asOfText, onRetryHome, onRetryChecks, retrying, onDismissAlerts }: {
  home: HomeSummary | null;
  homeLoading: boolean;
  homeFailed: boolean;
  /** null の間は確認中（8 項目が揃うまで画かない・裁定 111 ④） */
  attention: HomeAttention | null;
  asOfText: string;
  onRetryHome: () => void;
  onRetryChecks: () => void;
  retrying: boolean;
  onDismissAlerts: () => void;
}) {
  const navigate = useNavigate();
  return (
    <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-[1fr_1fr_1.25fr]" data-testid="home-top">
      <DayCard home={home} loading={homeLoading} failed={homeFailed} onRetry={onRetryHome} />
      <MonthCard home={home} loading={homeLoading} failed={homeFailed} />
      <AttentionCard att={attention} loading={homeLoading} asOfText={asOfText} onOpen={to => navigate(to)}
        onRetry={onRetryChecks} retrying={retrying} onDismissAlerts={onDismissAlerts} />
    </div>
  );
}
