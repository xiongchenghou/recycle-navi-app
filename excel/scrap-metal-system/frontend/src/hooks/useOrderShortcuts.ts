import { useEffect, useLayoutEffect, useRef } from 'react';
import { useScaleStore } from './useScaleLive';
import { useAuthStore } from '../stores/useAuthStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { actionForEvent, shortcutLive, type ShortcutActionId } from '../utils/orderShortcuts';

/**
 * 開単頁だけで効く ☰ 菜単のショートカット（本人の設定）。
 *
 * <p>🔴 <b>窓の捕獲段で一番先に</b>見る（大王「有最高执行权，可以覆盖系统快捷键」）。当たれば既定動作を止め、
 * 後ろの処理（F8 の iPad・Ctrl+S の保存など本頁の固定キー）へも渡さない。当たらないキーは素通し。</p>
 * <p>効かない時: 日本語入力の変換中・弹窗（aria-modal）が出ている間・下拉（select）の上の F4（Windows の展開）・大秤の開関 OFF の間の大秤のキー。
 * 入力欄に焦点があっても効く（Ctrl/Alt 付きか F キーしか録れないので打字とぶつからない）。</p>
 */
export function useOrderShortcuts(handlers: Partial<Record<ShortcutActionId, () => void>>): void {
  const operatorId = useAuthStore((s) => s.operatorId);
  const load = useOrderShortcutStore((s) => s.load);
  useEffect(() => { if (operatorId != null) void load(operatorId); }, [operatorId, load]);

  const handlersRef = useRef(handlers);
  useLayoutEffect(() => { handlersRef.current = handlers; });

  // 通信が切れて読み値が無い間（both=null）は最後に分かった開関のまま。切れた途端に F8 が iPad へ跳ばないように
  const truckKnown = useScaleStore((s) => (s.both ? !!s.both.truck?.enabled : null));
  const smallKnown = useScaleStore((s) => (s.both ? !!s.both.small?.enabled : null));
  useLayoutEffect(() => {
    useOrderShortcutStore.setState((st) => ({
      gate: { pageMounted: true, truckOn: truckKnown ?? st.gate.truckOn, smallOn: smallKnown ?? st.gate.smallOn },
    }));
  }, [truckKnown, smallKnown]);
  useLayoutEffect(() => () => {
    useOrderShortcutStore.setState({ gate: { pageMounted: false, truckOn: false, smallOn: false } });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const id = actionForEvent(useOrderShortcutStore.getState().bindings, e);
      if (!id) return;
      if (e.key === 'F4' && e.target instanceof HTMLSelectElement) return;
      // 秤の開関が OFF なら奪わない（F8 は iPad・F9 は小秤の今までのまま）
      if (!shortcutLive(id, useOrderShortcutStore.getState().gate)) return;
      // 今その操作が出来なくても（閉じる伝票が無い等）キーは本人の物 —— 後ろの固定キーへは渡さない
      e.preventDefault();
      e.stopImmediatePropagation();
      // 押し続け（OS のキーリピート）は 1 回だけ。キーは本人の物のまま押さえる —— 連発するとタブが次々に閉じる・増える
      if (e.repeat) return;
      handlersRef.current[id]?.();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
