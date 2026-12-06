package com.scrapmetalrecycling.exception;

import org.springframework.http.HttpStatus;

/**
 * 会社しらべの端末認証（V98）で利用者へ返す失敗。
 *
 * <p>{@link NtaLookupException} と同じ形（status + code + 固定の日本語）。
 * message は<b>サーバが決め打ちした文言</b>で、入力されたコードや令牌は 1 文字も混ぜない ——
 * 401 の本文は誰にでも届くので、総当たりへ「どこまで合っていたか」を教えない。</p>
 */
public class LookupDeviceException extends RuntimeException {

    private final HttpStatus status;
    private final String code;

    public LookupDeviceException(HttpStatus status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }
}
