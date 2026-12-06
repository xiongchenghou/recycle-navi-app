package com.scrapmetalrecycling.service;

import org.springframework.http.HttpStatus;

/** Stable HTTP/code contract for the typed cash-control API. */
public class CashControlException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final Object details;

    public CashControlException(HttpStatus status, String code, String message) {
        this(status, code, message, null);
    }

    public CashControlException(HttpStatus status, String code, String message, Object details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    public Object details() { return details; }
}
