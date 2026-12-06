package com.scrapmetalrecycling.dto;

/** 既定支払方法を直した結果。changed=false は「すでにその値」（事件は残さない）。 */
public record CustomerDefaultPaymentMethodResult(boolean changed, String method) {
    public boolean isChanged() { return changed; }
}
