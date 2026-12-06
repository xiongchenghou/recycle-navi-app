package com.scrapmetalrecycling.dto;

import java.time.LocalDate;

/**
 * wire v2 の 1 項目。<b>公開してよい事実だけ</b>を持つ。
 *
 * <p>契約 §7 の禁止事項をここで型として守る: 内部 60 項の細価・ダスト率・掛率・
 * 回収率・加工費・利益、Excel 備考、顧客、伝票、財務、操作者の個人情報は
 * <b>この型に入れる場所が無い</b>。DTO を通すことで「うっかり載る」経路を塞ぐ。</p>
 *
 * @param publicItemId 契約が固定した UUID（内部の商品 id ではない）
 * @param slug         契約が固定した slug
 * @param displayMode  highest / reference / range / quote
 * @param priceLow     quote のときだけ null。それ以外は正の整数（税込・円）
 * @param priceHigh    同上。range 以外では low と同値
 * @param unit         kg / t / item
 * @param effectiveDate 生効日（JST 業務日）
 * @param validUntil    有効期限（生効日以降）
 */
public record PublicPriceItemWire(
        String publicItemId,
        String slug,
        String displayMode,
        Integer priceLow,
        Integer priceHigh,
        String unit,
        LocalDate effectiveDate,
        LocalDate validUntil) {

    public static final String MODE_QUOTE = "quote";
    public static final String MODE_RANGE = "range";

    public PublicPriceItemWire {
        if (publicItemId == null || slug == null || displayMode == null || unit == null) {
            throw new IllegalArgumentException("公開項目の必須フィールドが欠けている");
        }
        if (effectiveDate == null || validUntil == null) {
            throw new IllegalArgumentException("生効日と有効期限は必須");
        }
        if (validUntil.isBefore(effectiveDate)) {
            throw new IllegalArgumentException(
                    "validUntil が effectiveDate より前: " + slug + " " + effectiveDate + " → " + validUntil);
        }
        if (MODE_QUOTE.equals(displayMode)) {
            if (priceLow != null || priceHigh != null) {
                throw new IllegalArgumentException("quote は両価とも null でなければならない: " + slug);
            }
        } else {
            if (priceLow == null || priceHigh == null) {
                throw new IllegalArgumentException("quote 以外は両価とも値が必要: " + slug);
            }
            if (priceLow <= 0 || priceHigh <= 0) {
                // 負数・0 を黙って丸めない。異常はここで止める（契約 §6）
                throw new IllegalArgumentException("公開価格は正の整数でなければならない: " + slug
                        + " low=" + priceLow + " high=" + priceHigh);
            }
            if (priceLow > priceHigh) {
                throw new IllegalArgumentException("priceLow > priceHigh: " + slug);
            }
            if (!MODE_RANGE.equals(displayMode) && !priceLow.equals(priceHigh)) {
                // reference / highest は「同じ正の整数」でなければならない
                throw new IllegalArgumentException(
                        displayMode + " は両価が同値でなければならない: " + slug);
            }
        }
    }

    /** taxIncluded は常に true（契約 §6）。列も wire も定数なので型で固定する */
    public boolean taxIncluded() {
        return true;
    }
}
