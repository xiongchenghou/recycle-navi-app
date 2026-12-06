/**
 * 売り伝票の状態バッジ（V48）。
 *
 * <h2>なぜ独立した判定が要るのか</h2>
 * <p>売り伝票の支払方法は<b>後端が常に CASH に固定する</b>
 * （{@code SlipService.resolveCreatePaymentMethod} — 売りは記帳できず買掛金にもならないので、
 * 月結・振込という値を持たせても画面と帳の口径が食い違うだけ、という理由）。</p>
 *
 * <p>そのため状態バッジの既存の枝「PRINTED かつ CASH → 現金済（緑）」へ落ちると、
 * <b>まだ一円も入っていない売りが「現金で受け取った」に見える</b>。
 * 2026-08-11 の実機巡検で「PRINTED+CASH は記帳ゼロでも緑の現金済」として
 * 独立した欠陥に挙がっていたもので、売りに「計上」が入った今こそ直せる。</p>
 *
 * <p>売りの金は<b>後から入る</b>（大王 2026-08-18:「卖给下游买家，钱后到」）。
 * だから売りで呼ぶべきは支払の状態ではなく<b>計上の状態</b>。</p>
 *
 * <h2>この判定を JSX に書かない理由</h2>
 * <p>プロジェクトの規約（CLAUDE.md）:「判断不要直接写在 JSX 里 — 这几个页面没有渲染测试、
 * 条件埋在 JSX 里就没人守得住」。ここに出しておけば純関数として固定できる。</p>
 */

import {
  SALE_RECORD_CONFIRMED_LABEL,
  SALE_RECORD_UNCONFIRMED_LABEL,
} from './slipStatusLabels';

export interface SaleSlipFace {
  label: string;
  /** 配色憲法に合わせた色味。緑=完了、藍=途中（印刷済と同じ扱い） */
  tone: 'green' | 'indigo';
}

/**
 * 売り伝票なら状態バッジの顔を返す。<b>売りでない・まだ紙を出していない・作廃なら null</b>
 * （＝呼び出し側の既存判定へ落とす）。
 *
 * @param slipType        伝票区分。'SALE' 以外は null を返す
 * @param status          伝票ステータス。VOID / SAVED は既存の判定に任せる
 *                        （作廃は赤の取消済、保存済は青 — どちらも売り買いで同じ顔でよい）
 * @param saleConfirmedAt 計上日時。null / undefined = 未計上
 */
export function saleSlipFace(
  slipType?: string | null,
  status?: string | null,
  saleConfirmedAt?: string | null
): SaleSlipFace | null {
  if (slipType !== 'SALE') return null;
  if (status === 'VOID' || status === 'SAVED') return null;
  return saleConfirmedAt
    ? { label: SALE_RECORD_CONFIRMED_LABEL, tone: 'green' }
    : { label: SALE_RECORD_UNCONFIRMED_LABEL, tone: 'indigo' };
}
