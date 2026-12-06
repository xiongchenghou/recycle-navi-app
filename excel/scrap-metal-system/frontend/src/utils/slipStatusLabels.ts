/**
 * 「出納帳へ記入した」状態の呼び名 — <b>唯一の正本</b>。
 *
 * <p><b>なぜ必要か</b>: 同じ「記帳済」が 8 か所に手書きされていた（タブ・印章・
 * 状態バッジ・取引履歴のバッジと絞り込み・ダッシュボード・出納帳の明細）。
 * 呼び名を変えるたびに <b>1 か所だけ古い言葉が残る</b>形になっていて、
 * 実際 2026-08-14 に「記帳取消」ボタンを「出納帳から外す」へ改名したときも、
 * 監査タイムラインのラベルだけが取り残されていた。</p>
 *
 * <p><b>なぜ全状態の表にしないのか</b>: 「作廃」は場所ごとに
 * <code>✕ 作廃</code> / <code>作[全角空白]廃</code> / <code>取消済</code> と<b>実際に文言が違う</b>
 * （タブ・印章・取引履歴）。全状態の <code>Record</code> にすると、その表は
 * 書いた瞬間に嘘になるか、さもなければ「呼び名の統一」という別件を
 * この改名に巻き込むことになる。ここは<b>出納帳記入の一族だけ</b>を持つ。
 * 他の状態を揃えるかどうかは、揃えると決めたときに別途やる。</p>
 *
 * <p><b>記号は呼び側が付ける</b>。印章は記号なし（<code>記入済</code>）、
 * タブと状態バッジは <code>✓</code> 付き。ここに ✓ を含めると印章にまで ✓ が付く。</p>
 */

/** 月結・振込の伝票かどうか。出納帳に載っても<b>まだ金は出ていない</b>側 */
export function isDeferredPayment(paymentMethod?: string | null): boolean {
  return paymentMethod === 'MONTHLY' || paymentMethod === 'TRANSFER';
}

/**
 * 出納帳に載った状態の呼び名（基礎語）。
 *
 * <p><b>2026-08-18 大王の裁定</b>で動作名が「出納帳へ記入」になったのに揃え、
 * 状態名も「記入済」系へ寄せる。⚠️ 前は「支払済」を検討したが、
 * <b>月結・振込の伝票は買掛金が立っただけで一円も出ていない</b>
 * （{@code CashManagementService.upsertPayableForSlip}）。「支払」を名乗ると、
 * 取引履歴が「払った」・買掛金画面が「未払」と<b>同じ伝票について逆のことを言う</b>。
 * 「記入済」は支払方法によらず正確 — {@link PAYMENT_CONFIRM_ACTION_LABEL} と同じ理由。
 * 本番の出納帳には既に月結・振込が居る（2026-08 実測 2 件 ¥95,100）。</p>
 */
export function paymentConfirmedLabel(paymentMethod?: string | null): string {
  if (isDeferredPayment(paymentMethod)) {
    return `記入済/${paymentMethod === 'MONTHLY' ? '月結' : '振込'}`;
  }
  return '記入済';
}

/**
 * 動作の呼び名（ボタン・メニュー項目・確認ダイアログの CTA）。
 *
 * <p><b>2026-08-18 大王の裁定</b>: 「記帳」→「出納帳へ記入」。
 * <b>記入先を名前に入れる</b>のが要点で、これは売り側と対になっている —
 * 買いは出納帳、売りは売鉄記録（{@link SALE_RECORD_ACTION_LABEL}）。
 * 大王の言葉:「买货就是出纳账，卖货就是卖铁记录」。</p>
 *
 * <p>⚠️「支払確定」にしなかった理由: <b>月結・振込は出納帳に載っても一円も出ていない</b>
 * （{@link paymentConfirmedLabel} の注意書きと同じ根拠・本番実測 2 件 ¥95,100）。
 * 「支払」と名乗ると、取引履歴が「払った」・買掛金画面が「未払」と
 * 同じ伝票について逆のことを言う。「出納帳へ記入」なら支払方法によらず正確。</p>
 */
export const PAYMENT_CONFIRM_ACTION_LABEL = '出納帳へ記入';

/**
 * 売り伝票を売鉄記録・売掛金へ載せる動作の呼び名。
 *
 * <p>買いの {@link PAYMENT_CONFIRM_ACTION_LABEL} と対。動詞を「記入」で揃え、
 * 記入先だけを変えてある — 同じ種類の操作だと一目で分かるように。</p>
 */
export const SALE_RECORD_ACTION_LABEL = '売鉄記録へ記入';

/**
 * 売り伝票の計上状態の呼び名。
 *
 * <p>⚠️ <b>「現金済」と出してはいけない。</b> 売りの支払方法は後端が常に CASH に固定する
 * （{@code SlipService.resolveCreatePaymentMethod}）ため、状態バッジの
 * 「PRINTED かつ CASH → 現金済」という既存の枝へ落ちると、
 * <b>まだ一円も入っていない売りが緑の「現金済」になる</b>（2026-08-11 の実測で指摘済み）。
 * 売りの金は後から入る（大王: 卖给下游买家，钱后到）ので、
 * 呼ぶべきは支払の状態ではなく<b>計上の状態</b>。</p>
 */
export const SALE_RECORD_CONFIRMED_LABEL = '計上済';
/** 紙は出したが売上にはまだ数えていない状態。預検・税理士CSVの「未計上」と同じ言葉で揃える */
export const SALE_RECORD_UNCONFIRMED_LABEL = '印刷済・未計上';

/**
 * 取消の呼び名。
 *
 * <p>画面のボタンは 2026-08-14 に「出納帳から外す」へ改名済み
 * （{@code CashManagementPage} の明細モーダル）。監査タイムラインだけが
 * 「記帳取消」のまま取り残されていたので、ここで同じ出どころに揃える。
 * ⚠️「支払取消」は<b>買掛金への支払を取り消す</b>操作として既に使われている
 * （{@code PayableService}・{@code /payables}）ので使わない。</p>
 */
export const PAYMENT_CONFIRM_CANCEL_LABEL = '出納帳から外す';
