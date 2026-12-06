import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ScaleHistoryRow } from '../../api/scaleHistory';
import type { TranslationKey } from '../../i18n/types';
import { useAuthStore } from '../../stores/useAuthStore';
import ScaleHistoryView, { type ScaleHistoryWriteTarget } from './ScaleHistoryView';

interface Props {
  /** 開いた時に決めた行き先の言葉（例「1 行目 総重量」）。無ければ null */
  label: string | null;
  use: (row: ScaleHistoryRow) => Promise<TranslationKey | null>;
  undo: () => Promise<void>;
  onClose: () => void;
  /** 開単中の車番（「最近 30 分」で黄色にする）。0・空は無し */
  plate?: string | number | null;
}

/**
 * 開単の上に開く大秤履歴。伝票の画面はこの裏で生きたまま（入力中の物を失わない）。
 * aria-modal で秤の ⇧F9 などの全局キーを止める。キーは裏へ漏らさない。
 */
export default function ScaleHistoryOverlay({ label, use, undo, onClose, plate }: Props) {
  const isAdmin = useAuthStore((s) => s.role) === 'ADMIN';
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  const target = useMemo<ScaleHistoryWriteTarget>(() => ({ label, use, undo }), [label, use, undo]);
  return createPortal(
    <div role="dialog" aria-modal="true" data-testid="scale-history-overlay" className="fixed inset-0 z-[1000] bg-surface">
      <ScaleHistoryView isAdmin={isAdmin} writeTarget={target} onBack={() => onCloseRef.current()} plate={plate == null ? null : String(plate)} />
    </div>,
    document.body,
  );
}
