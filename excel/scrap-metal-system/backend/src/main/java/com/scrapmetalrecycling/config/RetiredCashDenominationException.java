package com.scrapmetalrecycling.config;

/** Stable 422 contract for a denomination that is no longer accepted by cash APIs. */
public final class RetiredCashDenominationException extends RuntimeException {

    public static final String CODE = "CASH_DENOMINATION_RETIRED";

    public RetiredCashDenominationException(String field) {
        super(field + " は廃止されています。九金種だけを指定してください");
    }
}
