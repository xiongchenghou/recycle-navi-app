import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import {
  dataStatusMarks,
  dataStatusStateText,
  type CustomerDataStatus,
  type DataStatusMark,
  type MarkTone,
} from '../../utils/customerDataStatus';

/**
 * 一覧の各行の「資料の状態」—— 1 行に 4 つの小さな点「証 名 住 電」（大王 2026-10-25 客户页改版 ①・草稿 B）。
 * 揃っている項目は淡い灰、欠けている項目は赤。詳細は hover で浮かぶ札に出す（浮き層なので行も列も動かさない・裁定 111）。
 * 判定は後端 CustomerDataStatusSql → `dataStatusMarks`／`dataStatusStateText`。ここは見た目を当てるだけ。
 * 証件は画像を出さず状態だけ —— 小図は隣の「証明書」列（頁ごとに 1 回の監査で引く）。
 */

const DOT_CLASS: Record<MarkTone, string> = {
  ok: 'bg-[#c7c7cc] dark:bg-[#636366]',
  corporate: 'bg-[#c7c7cc] dark:bg-[#636366]',
  // 不確定＝灰の中抜き（欠けではないが全名とも言えない）
  unsure: 'border border-[#8e8e93] bg-transparent',
  missing: 'bg-[#d70015] dark:bg-[#ff453a]',
};

const LABEL_CLASS: Record<MarkTone, string> = {
  ok: 'text-content-secondary',
  corporate: 'text-content-secondary',
  unsure: 'text-content-secondary',
  missing: 'font-semibold text-[#d70015] dark:text-[#ff6961]',
};

const DOT_KEY = {
  idImage: 'dataStatus.dot.idImage',
  name: 'dataStatus.dot.name',
  address: 'dataStatus.dot.address',
  phone: 'dataStatus.dot.phone',
} as const;

const FIELD_KEY = {
  idImage: 'dataStatus.field.idImage',
  name: 'dataStatus.field.name',
  address: 'dataStatus.field.address',
  phone: 'dataStatus.field.phone',
} as const;

export default function CustomerDataStatusMarks({ status }: { status?: CustomerDataStatus | null }) {
  const { t } = useI18n();
  const ref = useRef<HTMLSpanElement>(null);
  const [tipAt, setTipAt] = useState<{ x: number; y: number } | null>(null);
  const marks = dataStatusMarks(status);
  if (!marks) return null;

  const stateOf = (m: DataStatusMark) => {
    const s = dataStatusStateText(m);
    return t(s.key, s.params);
  };
  const summary = marks.map((m) => `${t(FIELD_KEY[m.field])}: ${stateOf(m)}`).join(' / ');

  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setTipAt({ x: r.left, y: r.bottom + 6 });
  };

  return (
    <>
      <span ref={ref} role="presentation" className="inline-flex" onMouseEnter={show} onMouseLeave={() => setTipAt(null)}>
      <span
        role="img"
        aria-label={summary}
        className="inline-flex items-center gap-[9px] whitespace-nowrap text-[12px] leading-none"
        data-testid="data-status-marks"
      >
        {marks.map((m) => (
          <span key={m.field} data-field={m.field} data-tone={m.tone} className="inline-flex items-center gap-[3px]">
            <span aria-hidden="true" className={`block h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASS[m.tone]}`} />
            <span aria-hidden="true" className={LABEL_CLASS[m.tone]}>{t(DOT_KEY[m.field])}</span>
          </span>
        ))}
      </span>
      </span>
      {tipAt && createPortal(
        <div
          role="tooltip"
          data-testid="data-status-tip"
          className="pointer-events-none fixed z-[9999] min-w-[176px] rounded-lg border border-line bg-surface-card p-2.5 text-[12px] shadow-lg"
          style={{ left: tipAt.x, top: tipAt.y }}
        >
          <div className="mb-1.5 font-semibold text-content">{t('dataStatus.tip.title')}</div>
          {marks.map((m) => (
            <div key={m.field} className="flex items-center justify-between gap-4 py-0.5">
              <span className="inline-flex items-center gap-1.5 text-content-secondary">
                <span aria-hidden="true" className={`block h-1.5 w-1.5 rounded-full ${DOT_CLASS[m.tone]}`} />
                {t(FIELD_KEY[m.field])}
              </span>
              <span className={m.tone === 'missing' ? LABEL_CLASS.missing : 'text-content'}>{stateOf(m)}</span>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
