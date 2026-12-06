import type { TranslateParams } from '../i18n';
import type { TranslationKey } from '../i18n/types';
import type { NavEntry } from '../navConfig';

/**
 * 設定のまとめ頁「OCR 受付」の 6 格（/evolve v1 E1・大王 11-02「我接两个并行做」）。
 * 散らばっていた 6 つの入口を 1 か所へ並べ、各格に今の状態を 1 行で出す。入口は増やすだけで既存の導線は消さない。
 *
 * <p>格の見せる/隠すは行き先の頁の門（{@link NavEntry#roles}）と同じ — 操作員には「今日の受付」と「特典」だけが出る。
 * 判断と文言の組み立てはここ（純関数）。頁は並べるだけ。</p>
 */
export type CounterHubCard = 'devices' | 'today' | 'voice' | 'perks' | 'recording' | 'stats';

export const COUNTER_HUB_CARDS: readonly {
  key: CounterHubCard;
  /** 押したら行く所（会社設定の頁签は錨で開く） */
  to: string;
  /** 門を借りるナビ項目 */
  gatePath: string;
  titleKey: TranslationKey;
  descKey: TranslationKey;
}[] = [
  { key: 'devices', to: '/settings/counter-devices', gatePath: '/settings/counter-devices', titleKey: 'counterHub.card.devices', descKey: 'counterHub.desc.devices' },
  { key: 'today', to: '/settings/counter-today', gatePath: '/settings/counter-today', titleKey: 'counterHub.card.today', descKey: 'counterHub.desc.today' },
  { key: 'voice', to: '/settings/company#ocr-voice-cues', gatePath: '/settings/company', titleKey: 'counterHub.card.voice', descKey: 'counterHub.desc.voice' },
  { key: 'perks', to: '/settings/counter-perks', gatePath: '/settings/counter-perks', titleKey: 'counterHub.card.perks', descKey: 'counterHub.desc.perks' },
  { key: 'recording', to: '/settings/company#counter-screen-recording', gatePath: '/settings/company', titleKey: 'counterHub.card.recording', descKey: 'counterHub.desc.recording' },
  { key: 'stats', to: '/counter-ux-stats', gatePath: '/counter-ux-stats', titleKey: 'counterHub.card.stats', descKey: 'counterHub.desc.stats' },
];

/** 見えるナビ項目（{@code visibleEntries} の結果）から、出してよい格だけ。並びは固定 */
export function visibleCounterHubCards(visibleRoutes: readonly NavEntry[]): typeof COUNTER_HUB_CARDS[number][] {
  const paths = new Set(visibleRoutes.map(e => e.to));
  return COUNTER_HUB_CARDS.filter(c => paths.has(c.gatePath));
}

/** 各格の状態を作る材料（どれも既存の接口の返り値を細くした物） */
export interface CounterHubFacts {
  devices?: { active: number; connected: number };
  today?: { liveOpen: boolean; liveDevices: number };
  voice?: { disabledCues: number };
  perks?: { enabledDrinks: number; specialMinYen: number };
  recording?: { enabled: boolean; percent: number };
  stats?: { sessions: number; completed: number };
}

export type Translate = (key: TranslationKey, vars?: TranslateParams) => string;

/**
 * 格の状態 1 行。取れなかった（失敗・まだ）なら null —— 頁は「—」を出す（0 件と言わない）。
 * tone は色だけの手掛かり（文言だけで意味が通ること）。
 */
export function counterHubStatus(
  key: CounterHubCard,
  facts: CounterHubFacts,
  t: Translate,
): { text: string; tone: 'ok' | 'idle' | 'warn' } | null {
  switch (key) {
    case 'devices': {
      const f = facts.devices;
      if (!f) return null;
      if (f.active === 0) return { text: t('counterHub.status.devicesNone'), tone: 'warn' };
      return { text: t('counterHub.status.devices', { active: f.active, connected: f.connected }), tone: f.connected > 0 ? 'ok' : 'idle' };
    }
    case 'today': {
      const f = facts.today;
      if (!f) return null;
      return f.liveOpen
        ? { text: t('counterHub.status.todayOpen', { n: f.liveDevices }), tone: 'ok' }
        : { text: t('counterHub.status.todayClosed'), tone: 'idle' };
    }
    case 'voice': {
      const f = facts.voice;
      if (!f) return null;
      return f.disabledCues === 0
        ? { text: t('counterHub.status.voiceAll'), tone: 'ok' }
        : { text: t('counterHub.status.voiceOff', { n: f.disabledCues }), tone: 'idle' };
    }
    case 'perks': {
      const f = facts.perks;
      if (!f) return null;
      if (f.enabledDrinks === 0) return { text: t('counterHub.status.perksNone'), tone: 'warn' };
      return { text: t('counterHub.status.perks', { n: f.enabledDrinks, yen: f.specialMinYen.toLocaleString('ja-JP') }), tone: 'ok' };
    }
    case 'recording': {
      const f = facts.recording;
      if (!f) return null;
      if (!f.enabled) return { text: t('counterHub.status.recordingOff'), tone: 'idle' };
      return { text: t('counterHub.status.recordingOn', { pct: Math.round(f.percent) }), tone: f.percent >= 90 ? 'warn' : 'ok' };
    }
    case 'stats': {
      const f = facts.stats;
      if (!f) return null;
      if (f.sessions === 0) return { text: t('counterHub.status.statsNone'), tone: 'idle' };
      const pct = Math.round((f.completed / f.sessions) * 1000) / 10;
      return { text: t('counterHub.status.stats', { n: f.sessions, pct }), tone: 'ok' };
    }
  }
}
