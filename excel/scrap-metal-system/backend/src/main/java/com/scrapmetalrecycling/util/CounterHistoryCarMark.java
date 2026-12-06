package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.util.Locale;
import java.util.Objects;

/**
 * 受付の display_json に載る「PC で履歴の車を押した」印（裁定 223〔仮番〕・大王 2026-11-06 問答卡「先修错，两辆并列」）。
 *
 * <p>認人のとき、印と<b>同じ客・同じ車号・同じ 3 項</b>なら档案の主車を書き換えない（裁定 204 が 10-11 裁定 3 に優先）。
 * 手で直した値・客が iPad で直した値は 3 項が印と違うので、今までどおり裁定 3 で档案へ行く。
 * 値で比べるので、古い印が後から届いても客の直しは負けない。
 */
public final class CounterHistoryCarMark {
    public static final String KEY = "historyCar";
    private static final ObjectMapper JSON = new ObjectMapper();

    private CounterHistoryCarMark() {}

    /**
     * 車牌の窓（PC）から来た印を display へ書く。無い・壊れている印は消す（印を積まない PC の送信＝手で直した）。
     *
     * @return display が変わったか
     */
    public static boolean applyFromPc(ObjectNode display, String raw) {
        JsonNode next = parse(raw);
        JsonNode before = display.get(KEY);
        if (Objects.equals(before, next)) return false;
        if (next == null) display.remove(KEY);
        else display.set(KEY, next);
        return true;
    }

    /** この認人は、押された履歴の車そのものか */
    public static boolean protects(JsonNode display, long customerId, String plateNo) {
        JsonNode mark = display.path(KEY);
        if (!mark.isObject() || !mark.path("customerId").canConvertToLong()
                || mark.path("customerId").asLong() != customerId) return false;
        return Objects.equals(plateKey(text(mark.path("plateNo"))), plateKey(plateNo))
                && Objects.equals(text(mark.path("plateRegion")), text(display.path("plateRegion")))
                && Objects.equals(classKey(mark), classKey(display))
                && Objects.equals(text(mark.path("plateKana")), text(display.path("plateKana")));
    }

    private static JsonNode parse(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            JsonNode node = JSON.readTree(raw);
            return node != null && node.isObject() && node.path("customerId").canConvertToLong() ? node : null;
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            return null;
        }
    }

    private static String classKey(JsonNode node) {
        String value = text(node.path("plateClass"));
        return value == null ? null : value.toUpperCase(Locale.ROOT);
    }

    /** 前端 normalizePlateNo と同じ: 数字だけなら先頭の 0 を落とす（0247＝247） */
    private static String plateKey(String plateNo) {
        return plateNo == null || !plateNo.matches("\\d+") ? plateNo : plateNo.replaceFirst("^0+", "");
    }

    private static String text(JsonNode node) {
        if (!node.isTextual()) return null;
        String value = node.asText().strip();
        return value.isEmpty() ? null : value;
    }
}
