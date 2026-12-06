package com.scrapmetalrecycling.exception;

import java.util.Map;

/**
 * 売掛金（応収）の側が「この伝票は今は直せない」と言うとき。HTTP 409 で、画面が<b>出口</b>を出せるよう
 * {@code code} と {@code details} を運ぶ（大王 2026-10-09 Q-SALES-SPLIT ③④）。
 *
 * <p>コード: {@code SLIP_INVOICED}（請求書に載っている）／{@code SLIP_PAYMENT_SETTLED}（入金が済んで精算済み）／
 * {@code SLIP_BELOW_RECEIVED}（直した後の額が既に受け取った額より小さい）。</p>
 */
public class ReceivableLockedException extends IllegalStateException {
    public static final String INVOICED = "SLIP_INVOICED";
    public static final String SETTLED = "SLIP_PAYMENT_SETTLED";
    public static final String BELOW_RECEIVED = "SLIP_BELOW_RECEIVED";

    private final String code;
    private final transient Map<String, Object> details;

    public ReceivableLockedException(String code, String message, Map<String, Object> details) {
        super(message);
        this.code = code;
        this.details = details == null ? Map.of() : details;
    }

    public String getCode() { return code; }
    public Map<String, Object> getDetails() { return details; }
}
