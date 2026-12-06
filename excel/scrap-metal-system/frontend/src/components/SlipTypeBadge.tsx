import '../styles/order-tabs.css';
import { useI18n } from '../i18n/useI18n';

/**
 * 取引区分の小札。
 *
 * <p>⚠️ <b>2026-09-17 に方針が変わった</b>。以前は「取引名は全言語で日本語のまま短く」
 * だったが、大王の裁定で<b>中文を前・日本語を括弧で添える</b>形にした
 * （中文画面に日本語だけが出ているのを「中日が混ざっている」と指摘されたため）。</p>
 *
 * <p>日本語を捨てないのは、<b>紙（伝票）が日本語のまま</b>だから ——
 * 画面と紙を突き合わせる人が同じ語を見つけられなくなる。</p>
 *
 * <p>🔴 <b>小札だけは短い呼び名</b>（`slipType.*Short`）。タブバーは「常に一行」の
 * 裁定（2026-09-16）があり横幅が厳しく、括弧つきにすると実 CSS で
 * 47 → 103px（compact 36 → 85px）に育ち、一行に並ぶタブの数が減る。
 * 括弧つきの全称は<b>場所に余裕のある側</b>（取引区分ボタン・tooltip・絞り込み）が
 * 出す —— 大王の裁定 2026-09-17。</p>
 */
export default function SlipTypeBadge({ slipType, compact = false, className = '' }: {
  slipType?: 'PURCHASE' | 'SALE';
  compact?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const type = slipType === 'SALE' ? 'SALE' : 'PURCHASE';
  return <span
    className={`slip-type-badge${compact ? ' slip-type-badge--compact' : ''} ${className}`}
    data-slip-type={type}
  >{t(type === 'SALE' ? 'slipType.saleShort' : 'slipType.purchaseShort')}</span>;
}
