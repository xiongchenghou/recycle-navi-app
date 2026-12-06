package com.scrapmetalrecycling.config;

import org.springframework.http.HttpStatus;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 現金モジュールの「画面が code で分岐する」エラー（契約 CASH-API-CONTRACT）。
 * 本体は既存の形 {@code {status, error, code, message, timestamp, ...extras}}。message は日本語の全文（toast 用）で、
 * 画面の分岐は code で書く（文面で分岐すると三言語化で壊れる）。
 */
public class CashCodedException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final Map<String, Object> extras;

    public CashCodedException(HttpStatus status, String code, String message, Map<String, Object> extras) {
        super(message);
        this.status = status;
        this.code = code;
        this.extras = extras == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(extras));
    }

    public CashCodedException(HttpStatus status, String code, String message) {
        this(status, code, message, null);
    }

    public HttpStatus getStatus() { return status; }
    public String getCode() { return code; }
    public Map<String, Object> getExtras() { return extras; }
}
