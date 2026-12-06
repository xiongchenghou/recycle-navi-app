import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ScaleBoth, ScaleSource } from '../api/scale';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import { formatScaleKg, scaleReadingView } from '../utils/scaleTake';
import type { TruckBand } from '../utils/scaleTruckEntry';

/**
 * 開単頁の秤の札（D 草稿 v9 方案 B・大王 10-24 問答卡）。
 *
 * <p>🔴 <b>表の外の層（body へ portal・position:fixed）に浮かぶ</b>。表の中へ入れると明細の行・列が動く（裁定 111）うえ、
 * 表のスクロール枠（overflow）で 7 行目の札が切れる。札は焦点の行のダスト列の上（秤 2 台なら重量引まで）に右寄せで重なり、
 * 重量の欄の左には「▸」だけ。この行のダスト・重量引を一時的に隠すのは承知の上（大王 10-24）。</p>
 *
 * <p>描かない条件（開関 OFF・焦点が重量の欄に無い）は呼ぶ側が {@code sources} を空にして決める。</p>
 */

interface Props {
  both: ScaleBoth;
  sources: ScaleSource[];
  /** 焦点の重量の欄（▸ をこの左に置く） */
  input: HTMLInputElement;
  /** 札を重ねる列のセル（ダスト・秤 2 台なら重量引まで）。右端・幅をここから取る */
  cover: HTMLElement[];
  /** 断られた・入れた直後の一言（その場で差し替える・札の大きさは変えない） */
  notice: { source: ScaleSource; key: TranslationKey } | null;
  /** 大秤が ON のときの帯の姿（裁定 215）。揺れている間も押せる（予約）・0 や未接続もこの行で言う */
  truckBand?: TruckBand;
  /** 札に出す大秤のキー（行き先の格のキー。無ければ ⇧F9） */
  truckKey?: string;
  /** 札に出す小秤のキー。null ならキーの字を出さない（大秤 ON で F9 が皮重のとき。札は押せる） */
  smallKey?: string | null;
  /** 「上の皮重と同じ」の行（裁定 215 ⑦）。札の先頭に出す */
  copy?: { label: string; value: number; onCopy: () => void };
  onTake: (source: ScaleSource) => void;
}

interface Box { top: number; left: number; width: number; markLeft: number; markTop: number }

const LINE_PX = 26;

function measure(input: HTMLInputElement, cover: HTMLElement[], lines: number): Box | null {
  if (!input.isConnected || cover.length === 0) return null;
  const r = input.getBoundingClientRect();
  const first = cover[0].getBoundingClientRect();
  const last = cover[cover.length - 1].getBoundingClientRect();
  const height = lines * LINE_PX + 8;
  return {
    top: r.top + r.height / 2 - height / 2,
    left: first.left + 2,
    width: last.right - first.left - 4,
    markLeft: r.left - 11,
    markTop: r.top + r.height / 2 - 8,
  };
}

export default function ScaleTakeCard({ both, sources, input, cover, notice, truckBand, truckKey = '⇧F9', smallKey = 'F9', copy, onTake }: Props) {
  const { t } = useI18n();
  const lines = sources.length + (copy ? 1 : 0);
  const [box, setBox] = useState<Box | null>(() => measure(input, cover, lines));

  useLayoutEffect(() => {
    let raf = 0;
    const update = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setBox(measure(input, cover, lines))); };
    setBox(measure(input, cover, lines));
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', update, true); window.removeEventListener('resize', update); };
  }, [input, cover, lines]);

  // 大秤 ON の間は大秤の行を出さない（読み値は秤台条と格の預填・裁定 238）。「上の皮重と同じ」だけの札もある
  if (!box || (sources.length === 0 && !copy)) return null;
  return createPortal(
    <>
      <span
        aria-hidden="true"
        data-testid="scale-mark"
        className="fixed z-40 pointer-events-none text-blue-600 dark:text-blue-400 text-sm leading-4 font-bold"
        style={{ left: box.markLeft, top: box.markTop }}
      >▸</span>
      <div
        data-testid="scale-card"
        role="presentation"
        title={t('scale.imeHint')}
        className="fixed z-40 rounded-lg border border-blue-300 dark:border-blue-700 bg-surface-card shadow-lg px-1.5 py-1 flex flex-col"
        style={{ top: box.top, left: box.left, width: box.width }}
        // 押しても焦点を重量の欄から奪わない（続けて F9・Enter を打てる）
        onMouseDown={(e) => e.preventDefault()}
      >
        {copy && (
          <button
            type="button"
            tabIndex={-1}
            data-testid="scale-copy"
            onClick={copy.onCopy}
            className="flex items-center gap-1.5 rounded px-1 text-left whitespace-nowrap overflow-hidden hover:bg-blue-50 dark:hover:bg-blue-900/30 cursor-pointer"
            style={{ height: LINE_PX }}
          >
            <span className="min-w-0 truncate text-[11px] text-content-secondary">{copy.label}</span>
            <kbd className="shrink-0 text-[10px] leading-none px-1 py-0.5 rounded border border-line bg-surface-alt text-content-secondary">Ctrl+Shift+D</kbd>
            <span className="ml-auto shrink-0 tabular-nums text-base font-bold text-content">{formatScaleKg(copy.value)}</span>
          </button>
        )}
        {sources.map((source) => {
          const view = scaleReadingView(both[source]);
          const said = notice?.source === source ? t(notice.key) : null;
          const band = source === 'truck' ? truckBand : undefined;
          const ready = !said && (band ? band.kind === 'ready' || band.kind === 'moving' : view.kind === 'ready');
          return (
            <button
              key={source}
              type="button"
              tabIndex={-1}
              data-testid={`scale-take-${source}`}
              disabled={!ready}
              onClick={() => onTake(source)}
              className={`flex items-center gap-1.5 rounded px-1 text-left whitespace-nowrap overflow-hidden ${ready ? 'hover:bg-blue-50 dark:hover:bg-blue-900/30 cursor-pointer' : 'cursor-default'}`}
              style={{ height: LINE_PX }}
            >
              <span className="shrink-0 text-[11px] text-content-secondary">{t(source === 'small' ? 'scale.small' : 'scale.truck')}</span>
              {(source === 'small' ? smallKey : truckKey) && (
                <kbd className="shrink-0 text-[10px] leading-none px-1 py-0.5 rounded border border-line bg-surface-alt text-content-secondary">
                  {source === 'small' ? smallKey : truckKey}
                </kbd>
              )}
              <span className="ml-auto min-w-0 tabular-nums">
                {said ? (
                  <span className="text-xs text-amber-700 dark:text-amber-400">{said}</span>
                ) : band?.kind === 'reserved' ? (
                  <span className="text-xs text-amber-700 dark:text-amber-400">{t('scale.band.escHint')}</span>
                ) : band && (band.kind === 'moving' || band.kind === 'zero' || band.kind === 'noRow') ? (
                  <span className="text-base font-semibold text-content-tertiary">{band.text}<span className="ml-0.5 text-[11px] font-normal">kg</span></span>
                ) : view.kind === 'ready' ? (
                  <span className="text-base font-bold text-content">{view.text}<span className="ml-0.5 text-[11px] font-normal text-content-tertiary">kg</span></span>
                ) : view.kind === 'taken' ? (
                  <span className="text-base font-semibold text-content-tertiary">{view.text}<span className="ml-0.5 text-[11px] font-normal">✓</span></span>
                ) : (
                  <span className="text-xs text-content-tertiary border border-dashed border-line rounded px-1">{t('scale.manual')}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </>,
    document.body,
  );
}
