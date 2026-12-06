import { useI18n } from '../../i18n/useI18n';
import type { SlipCamText, SlipCamView } from '../../utils/slipTakeCam';
import '../../styles/rail-checkout.css';

/** 「この伝票の計量」の 1 格に出す秤上の車（字と色は `utils/slipTakeCam.slipCamText` が決める・ここは並べるだけ） */
export default function SlipCamTag({ c, swapped, compact = false }: { c: SlipCamText | null; swapped: SlipCamView['swapped'];
  /** 右の柱の表（幅 296px・5 桁の重さの横）: 📷 を外して番号を小さなナンバー札の形で出す */
  compact?: boolean }) {
  const { t } = useI18n();
  if (!c) return null;
  const raw = c.key ? t(c.key, c.params) : (c.text ?? '');
  const text = compact ? raw.replace(/^📷/u, '') : raw;
  const title = swapped ? t('slip.rail.weigh.camSwappedTip', { tare: swapped.tare, gross: swapped.gross }) : t('scaleHistory.cam.tip');
  return <span className={compact && c.key ? 'slip-cam slip-cam--chip' : 'slip-cam'} data-tone={c.tone} data-testid="slip-cam" title={title}>{text}</span>;
}
