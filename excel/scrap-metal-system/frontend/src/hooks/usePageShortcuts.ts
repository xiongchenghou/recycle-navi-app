import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { uiPrefsApi } from '../api/uiPrefs';
import { useI18n } from '../i18n/useI18n';
import {
  emptyPageBindings, pageActionFor, parsePageBindings, serializePageBindings,
  type PageBindings, type PageShortcutSpec,
} from '../utils/pageShortcuts';

/**
 * 開単頁の外の画面の快捷键（裁定 234〔仮番〕）。帳面は `utils/pageShortcuts.ts`。
 *
 * <ul>
 *   <li>本人の設定を `/ui-prefs/<prefKey>` から読む。読めなければ未設定のまま（画面の手は止めない）</li>
 *   <li>効かない時: 日本語入力の変換中・弹窗（aria-modal）が出ている間（設定窓で録っている間も）・押し続け（2 回目から）</li>
 *   <li>当たったキーは既定の動作を止め、その画面の操作だけを呼ぶ。当たらないキーは素通し</li>
 * </ul>
 * 保存は変えるたびにその場で、押した順に 1 本ずつ（後から着いた古い写しで最後の変更を消さない）。
 *
 * <p>`opts.active` を渡すと「弹窗が出ている間は効かない」の代わりにそれを聞く —— 弹窗（aria-modal）の<b>中</b>に在る操作
 * （顧客詳細の価格のお知らせ等・306③）用。宿主は「自分が最前面の層で、自分の上に何も開いていない」ときだけ true を返す。</p>
 */
export function usePageShortcuts<A extends string>(spec: PageShortcutSpec<A>, handlers: Partial<Record<A, () => void>>,
  opts?: { active?: () => boolean }) {
  const { t } = useI18n();
  const [bindings, setBindings] = useState<PageBindings<A>>(() => emptyPageBindings(spec));
  const bindingsRef = useRef(bindings);
  const handlersRef = useRef(handlers);
  const activeRef = useRef(opts?.active);
  useLayoutEffect(() => { handlersRef.current = handlers; activeRef.current = opts?.active; });
  useLayoutEffect(() => { bindingsRef.current = bindings; }, [bindings]);
  const changed = useRef(false);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    uiPrefsApi.get(spec.prefKey)
      .then(v => { if (alive && !changed.current) setBindings(parsePageBindings(spec, v)); })
      .catch(() => { /* 未設定のまま動かす */ });
    return () => { alive = false; };
  }, [spec]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const active = activeRef.current;
      if (active ? !active() : document.querySelector('[aria-modal="true"]')) return;
      const id = pageActionFor(spec, bindingsRef.current, e);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      handlersRef.current[id]?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [spec]);

  const save = useCallback((next: PageBindings<A>) => {
    changed.current = true;
    setBindings(next);
    saveQueue.current = saveQueue.current
      .then(() => uiPrefsApi.put(spec.prefKey, serializePageBindings(spec, next)))
      .catch(() => toast.error(t('shortcutSettings.saveFailed'), { id: `${spec.prefKey}-save` }));
  }, [spec, t]);

  return { bindings, save };
}
