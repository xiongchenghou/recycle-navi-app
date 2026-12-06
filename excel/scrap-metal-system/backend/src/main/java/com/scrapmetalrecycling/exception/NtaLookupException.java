package com.scrapmetalrecycling.exception;

import org.springframework.http.HttpStatus;

/**
 * 国税庁 Web-API 照会の安定した失敗型。
 *
 * <p>手本は {@code PriceCenterService.PriceCenterException}（status + code を持つ）と
 * {@link TaxReportDeliveryException}（固定コード）。ここは両方の性質が要る ——
 * 画面は code で分岐し、status はそのまま HTTP に出る。</p>
 *
 * <h2>message と hint は<b>固定の日本語</b>にすること</h2>
 * <p>国税庁の利用規約が「アプリケーションIDはサーバ側にのみ置く」と定めている。
 * 上流の応答本文・組み立てた URI・{@code IOException.getMessage()} には
 * ID を含む URL がそのまま入り得るので、<b>1 つも例外文に混ぜない</b>。
 * 原因を絞りたいときは、呼び出し元がログに upstreamStatus と code だけを出す。</p>
 *
 * <p>同じ理由で<b>原因例外（cause）を連結しない</b> —— スタックトレースが
 * ログに出た瞬間に、cause のメッセージ経由で URL が漏れる経路になる。</p>
 */
public class NtaLookupException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final String hint;

    public NtaLookupException(HttpStatus status, String code, String message, String hint) {
        super(message);
        this.status = status;
        this.code = code;
        this.hint = hint;
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    /** 利用者が次に何をすればよいかの一言。これも固定の日本語 */
    public String hint() {
        return hint;
    }
}
