/**
 * 開単頁の外の画面の快捷键（裁定 234〔仮番〕・大王 2026-11-12「按推荐的来」＝設定類の画面に共通の仕組み）。
 *
 * <p>画面ごとに 1 つの帳面（{@link PageShortcutSpec}）を持つ: 保存先 `/ui-prefs/<prefKey>`・操作の一覧・名前。
 * 使い方は 3 つだけ:</p>
 * <ol>
 *   <li>帳面を書く（例 `utils/storeAgentShortcuts.ts`）。🔴 後端 `UiPrefsService.ALLOWED_KEYS` に prefKey を 1 行足す</li>
 *   <li>画面で `usePageShortcuts(spec, handlers)`（`hooks/usePageShortcuts.ts`）</li>
 *   <li>「⌨ ショートカット」の釦から `PageShortcutDialog` を開く（本人がキーを録る）</li>
 * </ol>
 *
 * <p>キーの形・録れないキーの判断は開単と<b>同じ関数</b>（{@link comboFromEvent} / {@link rejectionOf}）を使う。
 * 🔴 <b>既定のキーは持たない</b>（裁定 234: 勝手に決めない）。保存の形は開単と同じ（未設定は false）。</p>
 */
import { comboFromEvent, rejectionOf } from './orderShortcuts';
import type { TranslationKey } from '../i18n/types';

export interface PageShortcutSpec<A extends string> {
  /** `/ui-prefs/<prefKey>`。後端の白名単に載っていること */
  prefKey: string;
  actions: readonly A[];
  labels: Record<A, TranslationKey>;
  /** 設定窓の見出しの下に出す「どこで効くか」の一行 */
  scopeKey: TranslationKey;
}

export type PageBindings<A extends string> = Record<A, string | null>;

export function emptyPageBindings<A extends string>(spec: PageShortcutSpec<A>): PageBindings<A> {
  return Object.fromEntries(spec.actions.map(id => [id, null])) as PageBindings<A>;
}

/** 保存値を読む。録れないキー・重複・形の崩れ・知らない操作は捨てる（未設定） */
export function parsePageBindings<A extends string>(spec: PageShortcutSpec<A>, value: unknown): PageBindings<A> {
  const out = emptyPageBindings(spec);
  const raw = value && typeof value === 'object' ? (value as { bindings?: unknown }).bindings : null;
  if (!raw || typeof raw !== 'object') return out;
  const seen = new Set<string>();
  for (const id of spec.actions) {
    const combo = (raw as Record<string, unknown>)[id];
    if (typeof combo === 'string' && rejectionOf(combo) == null && !seen.has(combo)) {
      out[id] = combo;
      seen.add(combo);
    }
  }
  return out;
}

/** 保存する形。🔴 未設定は false（後端 Jackson の non_null が null の鍵を落とすため・開単と同じ） */
export function serializePageBindings<A extends string>(spec: PageShortcutSpec<A>, b: PageBindings<A>): { version: 1; bindings: Record<A, string | false> } {
  const out = {} as Record<A, string | false>;
  for (const id of spec.actions) out[id] = b[id] ?? false;
  return { version: 1, bindings: out };
}

/** 録る（combo が null なら外す）。同じキーを持つ別の操作は未設定になる＝キーはこちらへ移る */
export function assignPageCombo<A extends string>(spec: PageShortcutSpec<A>, b: PageBindings<A>, id: A, combo: string | null): PageBindings<A> {
  const next = { ...b };
  if (combo) for (const other of spec.actions) if (other !== id && next[other] === combo) next[other] = null;
  next[id] = combo;
  return next;
}

/** 押されたキーに当たる操作（無ければ null） */
export function pageActionFor<A extends string>(spec: PageShortcutSpec<A>, b: PageBindings<A>, e: Parameters<typeof comboFromEvent>[0]): A | null {
  const combo = comboFromEvent(e);
  if (!combo) return null;
  return spec.actions.find(id => b[id] === combo) ?? null;
}

/** 同じキーを持つ別の操作（録ったときに「〇〇から移しました」と言うため） */
export function pageHolderOf<A extends string>(spec: PageShortcutSpec<A>, b: PageBindings<A>, combo: string, except: A): A | null {
  return spec.actions.find(id => id !== except && b[id] === combo) ?? null;
}
