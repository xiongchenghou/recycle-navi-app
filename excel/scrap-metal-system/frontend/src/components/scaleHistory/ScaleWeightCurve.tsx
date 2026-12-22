import { useEffect, useState } from 'react';
import { scaleHistoryApi, type ScaleHistoryCurve, type ScaleHistoryRow } from '../../api/scaleHistory';
import type { useI18n } from '../../i18n/useI18n';
import { jstToday } from '../../utils/priceHistoryStats';
import { CURVE_BOX as B, curveShape } from '../../utils/scaleCurve';

type T = ReturnType<typeof useI18n>['t'];
const num = (v: number) => v.toLocaleString('ja-JP', { maximumFractionDigits: 1 });

/** 右欄「重さの動き」（大王 2026-12-21「照草稿做」）。在る読数だけ取りに行き、待つ間も失敗しても枠の高さは同じ（裁定 111） */
export default function ScaleWeightCurve({ row, t }: { row: ScaleHistoryRow; t: T }) {
  const [got, setGot] = useState<{ id: number; curve: ScaleHistoryCurve | null } | null>(null);
  const has = !!row.curve;
  useEffect(() => {
    if (!has) return;
    const ac = new AbortController();
    scaleHistoryApi.curve(row.id, ac.signal)
      .then((curve) => { if (!ac.signal.aborted) setGot({ id: row.id, curve }); })
      .catch(() => { if (!ac.signal.aborted) setGot({ id: row.id, curve: null }); });
    return () => ac.abort();
  }, [row.id, has]);

  const mine = got?.id === row.id ? got : null;
  return (
    <div className="shv-sec shv-cv">
      <h5>{t('scaleHistory.curve.title')}</h5>
      {/* 動きは秤が 0 に戻ってから届く。endedAt はその重さが止まり終えた時刻で、降りた印ではない */}
      {!has ? (!row.endedAt ? <div>{t('scaleHistory.curve.onScale')}</div> : row.startedAt.slice(0, 10) === jstToday() ? (
        <div>{t('scaleHistory.curve.notYet')}</div>
      ) : (
        <>
          <div>{t('scaleHistory.curve.none')}</div>
          <p className="shv-note">{t('scaleHistory.curve.noneNote')}</p>
        </>
      )) : (
        <>
          {mine?.curve?.points?.length
            ? <Picture curve={mine.curve} value={row.value} t={t} />
            : <div className="shv-cvb">{t(mine ? 'scaleHistory.curve.failed' : 'scaleHistory.curve.loading')}</div>}
          <p className="shv-note">{t('scaleHistory.curve.legend')}</p>
        </>
      )}
    </div>
  );
}

function Picture({ curve, value, t }: { curve: ScaleHistoryCurve; value: number; t: T }) {
  const s = curveShape(curve, value);
  const from = curve.startedAt.slice(11, 19);
  const to = curve.endedAt.slice(11, 19);
  return (
    <svg className="shv-cvb" role="img" viewBox={`0 0 ${B.w} ${B.h}`} aria-label={t('scaleHistory.curve.alt', { from, to, kg: num(value) })}>
      {[0, s.top / 2, s.top].map((v, i) => {
        const y = B.bottom - (i / 2) * (B.bottom - B.top);
        return (
          <g key={v}>
            <line className="g" x1={B.left} x2={B.right} y1={y} y2={y} />
            <text x={B.left - 6} y={y + 4} textAnchor="end">{num(v)}</text>
          </g>
        );
      })}
      {s.bands.map((b, i) => <rect key={i} x={b.x} width={b.w} y={B.top} height={B.bottom - B.top} />)}
      <polyline points={s.line} />
      <circle cx={s.dot.x} cy={s.dot.y} r={4} />
      <text className="v" x={s.label.x} y={s.label.y} textAnchor="middle">{num(value)} kg</text>
      <text x={B.left} y={170}>{from}</text>
      <text x={B.right} y={170} textAnchor="end">{to}</text>
    </svg>
  );
}
