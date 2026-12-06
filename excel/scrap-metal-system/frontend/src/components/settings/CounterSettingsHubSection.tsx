import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import type { NavEntry } from '../../navConfig';
import { getTerminalOverview } from '../../api/counterTerminals';
import { listCounterShifts } from '../../api/counter';
import { fetchVoiceCueState } from '../../api/counterVoiceCues';
import { perkAdminApi } from '../../api/counterPerks';
import { fetchScreenStatus } from '../../api/counterScreen';
import { counterUxStatsApi } from '../../api/counterUxStats';
import { uxRangePreset } from '../../utils/counterUxStats';
import { jstToday } from '../../utils/transitionalDeduction';
import {
  counterHubStatus,
  visibleCounterHubCards,
  type CounterHubCard,
  type CounterHubFacts,
} from '../../utils/counterSettingsHub';

/** 各格の状態を既存の接口から 1 回だけ取る（轮询しない）。失敗した格は空のまま＝「—」 */
const LOADERS: Record<CounterHubCard, () => Promise<Partial<CounterHubFacts>>> = {
  devices: async () => {
    const o = await getTerminalOverview('OCR');
    const active = o.terminals.filter(x => x.status === 'ACTIVE');
    return { devices: { active: active.length, connected: active.filter(x => x.connected).length } };
  },
  today: async () => {
    const live = (await listCounterShifts()).find(s => s.mode === 'LIVE');
    return { today: { liveOpen: !!live, liveDevices: live?.devices.length ?? 0 } };
  },
  voice: async () => ({ voice: { disabledCues: (await fetchVoiceCueState()).disabled.length } }),
  perks: async () => {
    const s = await perkAdminApi.state();
    return { perks: { enabledDrinks: s.perks.filter(p => p.enabled).length, specialMinYen: s.specialMinYen } };
  },
  recording: async () => {
    const s = await fetchScreenStatus();
    return { recording: { enabled: s.enabled, percent: s.percent } };
  },
  stats: async () => {
    const r = uxRangePreset(7, jstToday());
    const total = (await counterUxStatsApi.stats(r.from, r.to, false)).data.total;
    return { stats: { sessions: total?.sessions ?? 0, completed: total?.completed ?? 0 } };
  },
};

const TONE: Record<'ok' | 'idle' | 'warn', string> = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  idle: 'text-content-secondary',
  warn: 'text-amber-700 dark:text-amber-400',
};

/**
 * 設定のまとめ頁「OCR 受付」（/evolve v1 E1）。宽屏 3×2・窄屏 1 列。
 * 状態の行は常に 1 行ぶんの高さを持つ（取りに行っている間は「…」、取れなければ「—」）＝ 届いても周りを動かさない（裁定 111）。
 */
export default function CounterSettingsHubSection({ visibleRoutes }: { visibleRoutes: readonly NavEntry[] }) {
  const { t } = useI18n();
  const cards = useMemo(() => visibleCounterHubCards(visibleRoutes), [visibleRoutes]);
  const [facts, setFacts] = useState<CounterHubFacts>({});
  const [settled, setSettled] = useState<ReadonlySet<CounterHubCard>>(new Set());

  const cardKeys = cards.map(c => c.key).join(',');
  useEffect(() => {
    let alive = true;
    setFacts({});
    setSettled(new Set());
    for (const key of cardKeys ? (cardKeys.split(',') as CounterHubCard[]) : []) {
      LOADERS[key]()
        .then(f => { if (alive) setFacts(prev => ({ ...prev, ...f })); })
        .catch(() => { /* 「—」を出す */ })
        .finally(() => { if (alive) setSettled(prev => new Set(prev).add(key)); });
    }
    return () => { alive = false; };
  }, [cardKeys]);

  if (cards.length === 0) return null;

  return (
    <section data-settings-section="counter">
      <h2 className="system-section-title text-sm font-bold text-content mb-2">{t('counterHub.title')}</h2>
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(card => {
          const status = counterHubStatus(card.key, facts, t);
          const text = status?.text ?? (settled.has(card.key) ? '—' : '…');
          return (
            <Link
              key={card.key}
              to={card.to}
              data-counter-hub-card={card.key}
              className="system-panel flex flex-col gap-1 rounded-xl border border-line bg-surface-card p-4 shadow-sm transition-colors hover:border-blue-500/60 hover:bg-surface-hover max-md:min-h-touch"
            >
              <span className="text-sm font-semibold text-content">{t(card.titleKey)}</span>
              <span className="text-xs text-content-tertiary">{t(card.descKey)}</span>
              <span
                data-counter-hub-status={card.key}
                className={`mt-1 block h-5 truncate text-sm font-medium ${status ? TONE[status.tone] : 'text-content-tertiary'}`}
              >
                {text}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
