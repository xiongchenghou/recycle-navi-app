import { useI18n } from '../../i18n/useI18n';
import type { RailWeighing } from '../../utils/railCheckout';
import { useTakePlates } from '../../hooks/useSlipTakeCam';
import { slipCamText, slipCamView, takeIdsKey, type SlipTakeIds } from '../../utils/slipTakeCam';
import SlipCamTag from './SlipCamTag';
import '../../styles/rail-checkout.css';

const kg = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const qty = (unit: string, n: number) => n.toLocaleString(undefined, { minimumFractionDigits: unit === 'kg' ? 1 : 0, maximumFractionDigits: 2 });

/**
 * 鎖定した伝票（印刷済・記入済・売鉄・作廃）で、大秤の格（296px）と<b>同じ位置・同じ高さ</b>に出す「この伝票の計量」
 * （大王 11-19 問答卡 Q2「甲：同位置换计量表」）。<b>実時の秤の読み値は出さない</b>（確定した伝票に動く数字を見せない）。
 * 数は伝票の明細から `utils/railCheckout.railWeighing` が足したものだけ。大秤／手入力の回数は行の印が無い伝票（開き直した物）では出さない。
 *
 * `mode="rest"`（大王 11-19 問答卡 4 問とも推荐「取数が終わったら大秤の格は退く」）: まだ編集できる伝票で取数が終わったとき、
 * 同じ表を<b>薄い灰の地</b>で出す。札は「計量終了」・下に灰の点と「もう一度量る ⇧F9」（押すと大秤に戻る）。いつ出すかは
 * `utils/railCheckout.scaleCardPhase` だけが決める（ここは並べるだけ）。
 */
export default function RailSlipWeighing({ weighing, mode = 'locked', onWake, takeIds, small = null }: {
  weighing: RailWeighing;
  /**
   * ② 小秤の単で退いている（大王 2026-12-05 D 稿 7BtAJkyZ）: 札は「この伝票」・下の一行は「手入力 N 回・大秤は読んでいません」。
   * 言い切れる時だけ（`railCheckout.scaleRestSmall`・rest のときだけ効く）
   */
  small?: { typed: number } | null;
  /** 総重量・皮重の取り入れ（`utils/slipTakeCam.slipTakeIds`）。称った時に秤の上に居た車を表の中段に出す（V231・記録だけ） */
  takeIds?: SlipTakeIds;
  mode?: 'locked' | 'rest';
  /** 灰の表の「もう一度量る」（rest のときだけ出す） */
  onWake?: () => void;
}) {
  const { t } = useI18n();
  const w = weighing;
  const ids = takeIds ?? { gross: null, tare: null };
  const plates = useTakePlates(takeIdsKey(ids));
  const cam = slipCamView(ids, plates);
  // 総重量と皮重で別の車: 下の一行（出所／注意書き）をその場で差し替える（行を足さない・裁定 111）
  const swappedLine = cam?.swapped ? t('slip.rail.weigh.camSwappedLine', { tare: cam.swapped.tare, gross: cam.swapped.gross }) : null;
  const smallNow = mode === 'rest' ? small : null;
  // 小秤の単は下の一行をその場で差し替える（行を足さない・裁定 111）
  const src = smallNow ? t('scale.rest.handOnly', { n: smallNow.typed }) : [
    w.source ? t('slip.rail.weigh.source', { scale: w.source.scale, manual: w.source.manual }) : null,
    t('slip.rail.weigh.lines', { n: w.lines }),
  ].filter(Boolean).join(' · ');
  return (
    <div className="rail-weigh" data-testid="rail-slip-weighing" data-mode={mode} data-small={smallNow ? '' : undefined}>
      <div className="rail-weigh__head">
        <b>{t('slip.rail.weigh.title')}</b>
        <span>{t(smallNow ? 'scale.rest.chipLocked' : mode === 'rest' ? 'slip.rail.weigh.restChip' : 'slip.rail.weigh.chip')}</span>
      </div>
      <table className="rail-weigh__rows">
        <tbody>
          {/* 中段は称った時に秤の上に居た車（無ければ空の格・行の高さも横の位置も変えない・裁定 111） */}
          <tr><td>{t('slip.rail.weigh.gross')}</td><td className="rail-weigh__cam"><SlipCamTag c={slipCamText(cam?.gross ?? null, cam?.swapped ?? null, 'gross')} swapped={null} compact /></td><td>{kg(w.gross)} kg</td></tr>
          <tr><td>{t('slip.rail.weigh.tare')}</td><td className="rail-weigh__cam"><SlipCamTag c={slipCamText(cam?.tare ?? null, cam?.swapped ?? null, 'tare', true)} swapped={cam?.swapped ?? null} compact /></td><td>{kg(w.tare)} kg</td></tr>
          <tr><td>{t('slip.rail.weigh.deduct')}</td><td className="rail-weigh__cam" /><td>{w.deduct > 0 ? `−${kg(w.deduct)}` : kg(0)} kg</td></tr>
        </tbody>
      </table>
      <div className="rail-weigh__net" data-testid="rail-slip-weighing-net">
        <span>{t('slip.rail.weigh.net')}</span>
        <b>
          {w.net.length === 0 ? (<>{kg(0)}<i>kg</i></>) : w.net.map((n, i) => (
            <span key={n.unit} data-unit={n.unit}>
              {i > 0 && <i className="rail-weigh__sep" aria-hidden="true">·</i>}
              {qty(n.unit, n.quantity)}<i>{n.unit}</i>
            </span>
          ))}
        </b>
      </div>
      {mode === 'rest' ? (
        <div className="rail-weigh__foot">
          <span className="rail-weigh__dot" aria-hidden="true" />
          {swappedLine
            ? <span className="rail-weigh__foot-src slip-cam" data-tone="warn" data-testid="rail-cam-swapped" title={swappedLine}>{swappedLine}</span>
            : <span className="rail-weigh__foot-src" title={src}>{src}</span>}
          <button type="button" className="rail-weigh__wake" data-testid="rail-scale-wake" onClick={onWake}>
            {t('slip.rail.weigh.wake')}<kbd>⇧F9</kbd>
          </button>
        </div>
      ) : (
        <div className="rail-weigh__src">{src}<br />{swappedLine
          ? <span className="slip-cam" data-tone="warn" data-testid="rail-cam-swapped">{swappedLine}</span>
          : t('slip.rail.weigh.note')}</div>
      )}
    </div>
  );
}
