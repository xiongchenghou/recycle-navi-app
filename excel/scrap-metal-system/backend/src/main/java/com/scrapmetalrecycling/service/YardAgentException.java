package com.scrapmetalrecycling.service;

import org.springframework.http.HttpStatus;

/**
 * 来場カメラ連携で「相手（エージェント）に伝えるべき断り」（V80）。
 *
 * <p>身分証写しの {@code CustomerIdDocumentService.IdDocumentException} と同じ形だが、
 * <b>入れ子ではなく単独のクラス</b>にしてある —— こちらは心跳・イベント・待機スナップの
 * 3 つのサービスが投げるので、どれか 1 つの内部クラスにすると残り 2 つがその 1 つに
 * 依存する形になる。</p>
 *
 * <h2>ステータスの使い分け</h2>
 * <ul>
 *   <li>{@code 400} … 送られてきたものの形が違う（画像・必須項目・許可されない値）。
 *       エージェントは<b>同じ内容で再送しても直らない</b>ので、spool から捨てて次へ進む</li>
 *   <li>{@code 429} … 受け取れる上限に達した（待機スナップの日次上限）。
 *       内容は正しいので、エージェントは<b>今日はもう送らない</b>で翌日に回す</li>
 * </ul>
 *
 * <p>⚠️ {@code code} は機械が読む。文言（{@code message}）は人が読む。
 * エージェント側で分岐するときは<b>必ず code を見る</b> —— 文言はいつでも変わる。</p>
 */
public class YardAgentException extends RuntimeException {

    private final HttpStatus status;
    private final String code;

    public YardAgentException(HttpStatus status, String code, String message) {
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
