package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.exception.ReceivableLockedException;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 売り伝票を Web で直す／編集に戻す前の<b>売掛金側の守門</b>（大王 2026-10-09 Q-SALES-SPLIT-RECEIVABLES ③④、A 預審 2026-10-10）。
 *
 * <p>大王の裁定は「打印後も到账までは自由に直せる。入金を登録した後でロック」。ただし直した結果が売掛金と食い違うのは許さない:
 * 以前は入金済み・請求書済みの伝票を直しても 200 が返り、売鉄記録・伝票は新しい数、売掛金・請求書・税理士 CSV は古い数のまま、
 * 画面にも何も出なかった。ここで次の表のとおり止める。</p>
 *
 * <pre>
 *  請求書に載っている           → 拦（SLIP_INVOICED）          出口: 請求書を取り消してから（管理者）
 *  精算済み（settled）          → 拦（SLIP_PAYMENT_SETTLED）   出口: 売掛金画面で入金を取り消してから
 *  既収 &gt; 0 かつ 新額 &lt; 既収     → 拦（SLIP_BELOW_RECEIVED）    出口: 同上
 *  既収 &gt; 0 かつ 新額 ≥ 既収     → 通す（出荷額を更新し状態を判り直す）
 *  入金なし・請求書なし          → 通す
 * </pre>
 *
 * <p>新額は {@code slip.totalAmount}（税込・焼いた額）だけを使う。別の計算はしない。SALE→PURCHASE の区分変更は
 * 「売り側の新額 = 0」として同じ表に落とす（有入金・請求書なら止まる）。</p>
 *
 * <p>🔒 判断の前に派生出荷を {@code FOR UPDATE} で取る（判断と書き込みの間に別の窓が入金を登録しても漏れない）。
 * 錠順は 伝票 → 出荷。{@code SlipService.update} は先に伝票を取り、入金側は出荷しか取らないので逆順にならない。</p>
 *
 * <p>作廃の門 {@link ShipmentService#assertSlipVoidableForReceivable} とは別の意味（あれは「消込が 1 円でもあれば作廃不可」）だが、
 * 入金・請求書の読み方は {@link ShipmentService#receivableState} の 1 か所を共有する。</p>
 */
@Component
@RequiredArgsConstructor
public class ReceivableEditGuard {

    private final ShipmentMapper shipmentMapper;
    private final ShipmentService shipmentService;

    /** 「編集に戻す」（印刷取消）の前。新額はまだ無いので 請求書／精算済み だけを見る。 */
    public void assertCanReopen(Slip slip) {
        check(slip, null);
    }

    /** 保存の前。{@code newSlipType} が SALE でなければ売り側の新額は 0 とみなす。 */
    public void assertEditable(Slip slip, String newSlipType, BigDecimal newTotal) {
        BigDecimal effective = "SALE".equals(newSlipType) && newTotal != null ? newTotal : BigDecimal.ZERO;
        check(slip, effective);
    }

    private void check(Slip slip, BigDecimal newTotalOrNull) {
        if (slip == null || slip.getId() == null) return;
        Shipment shipment = shipmentMapper.lockDerivedBySlipId(slip.getId());
        if (shipment == null || "voided".equals(shipment.getStatus())) return;   // 派生出荷が無い（売り伝票でない／未計上）
        ShipmentService.ReceivableState state = shipmentService.receivableState(shipment);

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("slipNo", slip.getSlipNo());
        details.put("shipmentNo", shipment.getShipmentNo());
        details.put("customerName", shipment.getCustomerName());
        details.put("received", state.paid());
        if (newTotalOrNull != null) details.put("newTotal", newTotalOrNull);

        if (state.invoiced()) {
            details.put("invoiceNo", state.invoiceNo());
            throw new ReceivableLockedException(ReceivableLockedException.INVOICED,
                    "伝票No." + slip.getSlipNo() + " は請求書"
                            + (state.invoiceNo() != null ? " No." + state.invoiceNo() : "")
                            + " に載っているため直せません。先に「請求書」画面で該当の請求書を取り消してから直してください（請求書の取消は管理者権限が必要です）。",
                    details);
        }
        if (state.settled()) {
            throw new ReceivableLockedException(ReceivableLockedException.SETTLED,
                    "伝票No." + slip.getSlipNo() + " は入金が済んで精算済み（受取 " + state.paid().toPlainString()
                            + "円）のため直せません。先に「売掛金」画面で該当の入金登録を取り消してから直してください。",
                    details);
        }
        if (newTotalOrNull != null && state.hasPayment() && newTotalOrNull.compareTo(state.paid()) < 0) {
            throw new ReceivableLockedException(ReceivableLockedException.BELOW_RECEIVED,
                    "直した後の金額 " + newTotalOrNull.toPlainString() + "円 が、既に受け取った " + state.paid().toPlainString()
                            + "円 より小さくなります。先に「売掛金」画面で入金登録を取り消してから直してください。",
                    details);
        }
    }
}
