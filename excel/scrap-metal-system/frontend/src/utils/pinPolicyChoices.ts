import { CTA_ENTRY, PUBLIC_TREND_PATH, ROUTE_ENTRIES, type NavEntry } from '../navConfig';
import { ALWAYS_PIN_PROTECTED } from '../pinProtectedRoutes';
import type { TranslationKey } from '../i18n/types';

/**
 * PIN 方針の画面で「勾える画面」の一覧。
 *
 * ⚠️ <b>ここで清单を手書きしない。</b> `navConfig.ts` から引く。手書きすると
 * 画面が増えたときに片方だけ増え、「守れるはずなのに選択肢に出ない」が起きる
 * （このリポジトリで実際に何度も起きている「二重管理」の形）。
 */
export interface PinPolicyChoice {
  to: string;
  label: string;
  /** 画面へ出すときはナビと同じ翻訳キーを使う */
  labelKey: TranslationKey;
  /** ADMIN 限定の画面か（表示の補助。方針そのものには影響しない） */
  adminOnly: boolean;
  /** 方針から外せない（PIN 方針の設定画面そのもの） */
  locked: boolean;
}

/** 方針の対象にしても意味が無い画面（PIN を持っていない前提で使う場所） */
// /trend はログインの外（PinGate の外）の客向け頁なので、選ばせても守れない
const EXCLUDED = new Set<string>(['/settings/pin', PUBLIC_TREND_PATH]);

export function pinPolicyChoices(entries: NavEntry[] = [CTA_ENTRY, ...ROUTE_ENTRIES]): PinPolicyChoice[] {
  const locked = new Set<string>(ALWAYS_PIN_PROTECTED);
  return entries
    .filter(e => !EXCLUDED.has(e.to))
    .map(e => ({
      to: e.to,
      label: e.label,
      labelKey: e.labelKey,
      adminOnly: (e.roles ?? []).includes('ADMIN'),
      locked: locked.has(e.to),
    }));
}

/** 施錠までの秒数の選択肢。自由入力にしない（「30 分」を秒で打たせない） */
export const IDLE_LOCK_CHOICES = [
  { seconds: 30, label: '30秒' },
  { seconds: 60, label: '1分' },
  { seconds: 180, label: '3分（既定）' },
  { seconds: 300, label: '5分' },
  { seconds: 600, label: '10分' },
  { seconds: 1800, label: '30分' },
  { seconds: 3600, label: '60分' },
] as const;

/**
 * 保存する形へ正規化。⚠️ 外せない画面は<b>必ず含めて</b>送る —
 * 画面側で checkbox を disabled にしていても、送る値から落ちていれば
 * DB 上は外れた状態になり、次の読み込みで前端の ALWAYS だけが頼りになる
 * （二重の守りの片方が黙って消える）。
 */
export function toSavedPaths(selected: Iterable<string>): string[] {
  const set = new Set<string>(selected);
  for (const p of ALWAYS_PIN_PROTECTED) set.add(p);
  return [...set].sort();
}
