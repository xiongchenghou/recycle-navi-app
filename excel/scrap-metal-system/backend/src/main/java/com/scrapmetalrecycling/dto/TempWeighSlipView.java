package com.scrapmetalrecycling.dto;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 一覧・詳細の表示用。{@code items} は詳細のときだけ入る（正式開単へ呼び出すときの
 * 「仮条の単価」の参考表示に使う冻結内容。<b>単価を開単の欄へ自動で入れてはいけない</b>）。
 * 操作員の ID は外へ出さない。
 *
 * <p>{@code totalWeight} は正味の合計（kg）。{@code totalAmount} / {@code taxAmount} は
 * 全行に単価があるときだけ値が入り、無いときは {@code null}。</p>
 */
public record TempWeighSlipView(
        Long id,
        int tempNo,
        String tempNoLabel,
        String status,
        String slipType,
        String itemSummary,
        BigDecimal totalWeight,
        BigDecimal totalAmount,
        BigDecimal taxAmount,
        boolean priceComplete,
        String salePriceTaxMode,
        BigDecimal taxRate,
        String customerName,
        String plateNo,
        String operatorName,
        LocalDateTime issuedAt,
        int printCount,
        Long convertedSlipId,
        /** 転記先の正式伝票の番号（一覧・詳細で「伝票 No. 100245」と出す。伝票が引けなければ null） */
        Integer convertedSlipNo,
        LocalDateTime convertedAt,
        /** AUTO_LINK（開単の保存後に自動）／MANUAL（手で転記済みにした） */
        String convertSource,
        List<TempWeighSlipPayload.Item> items) {
}
