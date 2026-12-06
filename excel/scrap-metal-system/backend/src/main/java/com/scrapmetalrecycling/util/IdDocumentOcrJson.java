package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;

/**
 * 証件 OCR の生の返り（{@code ocr_json}）から、控えに残す 3 つを取り出す（便1）。
 *
 * <h2>なぜ専用の関数が要るのか</h2>
 *
 * <p>{@code ocr_json} は {@code IdDocumentOcrClient.OcrFields} をそのまま JSON にした物。
 * Jackson の {@code non_null} 設定で<b>値が無い欄は鍵ごと消える</b>ので、
 * 「鍵が無い」「null」「空文字」の 3 通りを毎回同じように畳む必要がある。
 * これを読む場所が増えるたびに書き写すと、片方だけ直っている形になる。</p>
 *
 * <h2>🔴 推測して埋めない</h2>
 *
 * <p>読めなかった欄は {@code null} のまま返す。日付が ISO でなければ {@code null}
 * （{@code IdDocumentOcrService.parseDate} と同じ口径 —— 和暦の変換は OCR 側の責任で、
 * ここまで来る値は既に ISO になっている）。ここで「たぶんこうだろう」を入れると、
 * <b>法定の記録に機械の当て推量が混ざる</b>。</p>
 */
public final class IdDocumentOcrJson {

    /** 使い回してよい（スレッドセーフ）。毎回 new すると読むたびに初期化が走る */
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private IdDocumentOcrJson() {
    }

    /**
     * @param name 証件に印刷されている氏名。<b>客が直した値ではない</b>（裁定 71-4）
     * @param address 証件の住所。申告の住所とは別物（二組に分けるのはこの 1 項目だけ）
     * @param birthDate 生年月日。読めなければ {@code null}
     */
    public record Read(String name, String address, LocalDate birthDate) {

        /** 3 つとも空なら、書きに行く意味が無い */
        public boolean isEmpty() {
            return name == null && address == null && birthDate == null;
        }
    }

    private static final Read EMPTY = new Read(null, null, null);

    /** {@code ocr_json}（文字列でも {@code null} でも可）から読む。壊れた JSON は空として扱う */
    public static Read read(Object ocrJson) {
        if (ocrJson == null) return EMPTY;
        String raw = String.valueOf(ocrJson).trim();
        if (raw.isEmpty()) return EMPTY;
        try {
            JsonNode node = MAPPER.readTree(raw);
            if (node == null || !node.isObject()) return EMPTY;
            return new Read(IdDocumentNameCleaner.clean(text(node, "name")), text(node, "address"), date(text(node, "birthDate")));
        } catch (Exception e) {
            // 壊れた JSON でここから例外を投げると、写しの紐付けごと巻き戻る
            return EMPTY;
        }
    }

    /**
     * 老客の認人に渡す材料（大王 2026-09-25 19:2x）。氏名は<b>客が直した方があればそれ、無ければ OCR</b>、
     * それに証件の生年月日・住所・番号・種別。
     *
     * @param declaredName 客が iPad で直した氏名（無ければ null）
     */
    public static CounterDocumentMatch.Probe probe(Object ocrJson, String declaredName) {
        Read read = read(ocrJson);
        String docNo = null;
        String docType = null;
        if (ocrJson != null && !String.valueOf(ocrJson).isBlank()) {
            try {
                JsonNode node = MAPPER.readTree(String.valueOf(ocrJson));
                if (node != null && node.isObject()) {
                    docNo = text(node, "docNo");
                    docType = text(node, "docType");
                }
            } catch (Exception e) {
                // 壊れた JSON は番号なしとして扱う（read と同じ）
            }
        }
        // 客が直した氏名があればそれだけ（OCR の欠けた読みは入れない・A の #293 審査）
        return CounterDocumentMatch.Probe.fromReads(declaredName, read.name(), read.birthDate(),
                read.address(), docNo, docType);
    }

    /** 鍵が無い・null・空白は、全部 {@code null} に畳む */
    private static String text(JsonNode node, String field) {
        JsonNode v = node.get(field);
        if (v == null || v.isNull()) return null;
        String s = v.asText("").trim();
        return s.isEmpty() ? null : s;
    }

    private static LocalDate date(String iso) {
        if (iso == null) return null;
        try {
            return LocalDate.parse(iso);
        } catch (DateTimeParseException e) {
            return null;
        }
    }
}
