package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;

import java.time.LocalDateTime;

/**
 * 取引履歴の「証件」列の小図 1 枚（{@code GET /slips/id-thumbs}・規格 §3.7-5）。
 *
 * <p>出せる小図の在る伝票だけが返る（疎ら）。返らなかった伝票の格子は前端が態だけで描く。</p>
 *
 * @param slipId      伝票 id
 * @param evidence    後端が計算し直した態（THIS_SLIP / REUSED / ON_FILE）。<b>クライアントの言う態は信じない</b>
 * @param source      {@code INTAKE}（台帳が凍結した受付の預かり）／ {@code DOCUMENT}（顧客の控え）
 * @param intakeId    INTAKE のときの預かり id（拡大は {@code /id-document-intake/{id}/image}）
 * @param documentId  DOCUMENT のときの控え id
 * @param customerId  伝票の顧客
 * @param contactId   DOCUMENT が法人の担当者の枠なら担当者 id（拡大は {@code ?contactId=}）
 * @param docType     書類種別
 * @param capturedAt  この画像を取った時刻（預かり: 作成時刻／既往の複製: 元を読んだ時刻／控え: 今の控えの作成時刻）
 * @param sha256      元画像の sha256（前端の LRU の鍵・差し替えの検知）
 * @param thumbMime   常に image/jpeg
 * @param thumbBase64 data URL の頭を付けない base64
 * @param width       小図の幅（px）
 * @param height      小図の高さ（px）
 */
public record SlipIdThumbDTO(
        Long slipId,
        String evidence,
        String source,
        Long intakeId,
        Long documentId,
        Long customerId,
        Long contactId,
        String docType,
        @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss") LocalDateTime capturedAt,
        String sha256,
        String thumbMime,
        String thumbBase64,
        int width,
        int height) {

    public static final String SOURCE_INTAKE = "INTAKE";
    public static final String SOURCE_DOCUMENT = "DOCUMENT";
}
