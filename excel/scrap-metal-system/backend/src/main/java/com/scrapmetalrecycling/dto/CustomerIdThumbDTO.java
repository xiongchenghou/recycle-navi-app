package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;

import java.time.LocalDateTime;

/**
 * 顧客管理の一覧の「証明書」列の小図 1 枚（{@code GET /customers/id-thumbs}・大王 2026-10-25 問答卡②）。
 *
 * <p>証明書（表・非テストの控え）を持つ顧客だけが返る（疎ら）。返らなかった顧客の格は空のまま。
 * 「持つ」の口径は顧客管理の状態条（{@code CustomerDataStatusSql.ID_IMAGE_HAS}）と同じ。</p>
 *
 * @param customerId  顧客 id
 * @param documentId  控え id
 * @param contactId   法人の担当者の枠なら担当者 id（拡大は {@code ?contactId=}）。個人の枠は null
 * @param docType     書類種別
 * @param capturedAt  今の控えの作成時刻
 * @param sha256      元画像の sha256（前端の鍵・差し替えの検知）
 * @param thumbMime   常に image/jpeg
 * @param thumbBase64 data URL の頭を付けない base64
 * @param width       小図の幅（px）
 * @param height      小図の高さ（px）
 */
public record CustomerIdThumbDTO(
        Long customerId,
        Long documentId,
        Long contactId,
        String docType,
        @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss") LocalDateTime capturedAt,
        String sha256,
        String thumbMime,
        String thumbBase64,
        int width,
        int height) {
}
