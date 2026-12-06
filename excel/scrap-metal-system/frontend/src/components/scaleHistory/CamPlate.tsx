import type { ScaleHistoryCam } from '../../api/scaleHistory';
import type { TranslationKey } from '../../i18n/types';
import type { useI18n } from '../../i18n/useI18n';
import { camFullText, camLabel, camPlateParts, camSourceTag, type CamSourceTag } from '../../utils/scaleCamPlate';
import { hms } from '../../utils/scaleHistoryQuery';

type T = ReturnType<typeof useI18n>['t'];

const SRC_LABEL: Record<CamSourceTag, TranslationKey> = { f8: 'scaleHistory.src.f8', auto: 'scaleHistory.src.auto' };
const SRC_TIP: Record<CamSourceTag, TranslationKey> = { f8: 'scaleHistory.src.tip.f8', auto: 'scaleHistory.src.tip.auto' };
const ELS = ['region', 'classNo', 'kana'] as const;

/**
 * 「车牌（摄像头读的）」の 1 枠（裁定 347〔仮番〕・D 稿 HAU5）。読めた要素だけ並べ、欠けた要素は灰色の「·」。
 * 誰が読んだか（F8＝青・自動＝灰）と、伝票の車番と違うとき橙の「对不上」を後ろに付ける。
 * 読めていない状態（板なし・待読・読み違い）は今までの札。何も無ければ「—」。判断は utils/scaleCamPlate
 */
export default function CamPlate({ cam, diff = false, t }: { cam: ScaleHistoryCam | null | undefined; diff?: boolean; t: T }) {
  const p = camPlateParts(cam);
  const src = camSourceTag(cam);
  const tags = (
    <>
      {src && <span className={`shv-src ${src}`} title={t(SRC_TIP[src])}>{t(SRC_LABEL[src])}</span>}
      {diff && <span className="shv-bad" title={t('scaleHistory.cam.diffTip')}>{t('scaleHistory.cam.bad')}</span>}
    </>
  );
  if (p) {
    return (
      <span className="shv-cp2" title={camFullText(cam) ?? undefined}>
        <span className={`shv-plate ${p.weak ? 'wk' : ''}`}>
          {ELS.map((k) => <span key={k} className="el">{p[k] ?? <span className="gap">·</span>}</span>)}
          <span className="no">{p.no ?? <span className="gap">·</span>}{p.weak ? '?' : ''}</span>
        </span>
        {tags}
      </span>
    );
  }
  const l = camLabel(cam);
  if (l) {
    return (
      <span className="shv-cp2">
        <span className={`shv-cam ${l.tone}`} title={t('scaleHistory.cam.tip')}>{t(l.key, l.params)}</span>
        {tags}
      </span>
    );
  }
  return <span className="shv-cp2 e">—</span>;
}

/**
 * 右欄の「车牌（摄像头读的）」の箱（裁定 347〔仮番〕・D 稿 HAU5）。按车看の趟と按时间の読数で同じ物を出す。
 * 読んだ時刻は F8・自動で読んだ物だけ（その時に撮った物には時刻が無い）。withDay: 期間が複数日なら日付も
 */
export function CamPlateBox({ cam, diff = false, t, withDay = false }: { cam: ScaleHistoryCam | null | undefined; diff?: boolean; t: T; withDay?: boolean }) {
  const at = cam?.lookTakenAt && camSourceTag(cam) ? cam.lookTakenAt : null;
  return (
    <div className="shv-box">
      <h5>{t('scaleHistory.plateBox.title')}</h5>
      {camPlateParts(cam) || camLabel(cam)
        ? <CamPlate cam={cam} diff={diff} t={t} />
        : <span className="e">{t('scaleHistory.plateBox.none')}</span>}
      {at && (
        <dl className="shv-ev">
          <dt>{t('scaleHistory.plateBox.at')}</dt>
          <dd>{withDay ? `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))} ` : ''}{hms(at)}</dd>
        </dl>
      )}
    </div>
  );
}
