package com.scrapmetalrecycling.exception;

/** 税理士報告のメール配送基盤が利用できないときの安定した失敗型。 */
public class TaxReportDeliveryException extends RuntimeException {

    public static final String CODE = "TAX_REPORT_DELIVERY_UNAVAILABLE";

    public TaxReportDeliveryException(String message) {
        super(message);
    }

    public TaxReportDeliveryException(String message, Throwable cause) {
        super(message, cause);
    }
}
