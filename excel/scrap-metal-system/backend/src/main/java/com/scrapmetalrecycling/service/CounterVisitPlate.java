package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.Map;

/**
 * 受付（{@code counter_sessions}）の<b>今日の車号</b>。老客を車号で探すのも、新しい客に車号を持たせるのも、これ 1 つを読む。
 *
 * <p>🔴 なぜ要るか（Q 交接 2026-10-11 修法 7）: PC は車号を入れずに受付を渡せ（{@code plateNo: tab.plateNo || null}）、
 * 後から打った車号は明細の送信で<b>表示 JSON の {@code plateNo} にだけ</b>載る —— 受付の列 {@code plate_no} は作成後に誰も書かない。
 * 以前は老客探し（{@code automaticEvidence}・車号＋姓・手選びの候補・車号の補助・「同じ車号に以前のお客様」）が列だけを読み、
 * 新規作成（Q-29 {@link CustomerDocumentResolutionService#newCustomerPlateNo}）は表示 JSON まで読んでいた。
 * 結果、後から車号を入れた受付では<b>同じ車号の老客が候補に出ないまま、同じ車号で新しい客が作られる</b>（重複档）。</p>
 *
 * <p>規則: 列に車号があれば列（受付を渡した時の車号）、空なら表示 JSON の {@code plateNo}。空・{@code "0"} は「車号なし」＝ {@code null}。</p>
 */
final class CounterVisitPlate {
    private static final ObjectMapper JSON = new ObjectMapper();

    private CounterVisitPlate() {}

    /** {@code SELECT * FROM counter_sessions} の 1 行から（{@code plate_no}・{@code display_json} を読む） */
    static String of(Map<String, Object> visit) {
        if (visit == null) return null;
        Object column = visit.get("plate_no");
        Object display = visit.get("display_json");
        return of(column == null ? null : column.toString(), display);
    }

    /** 列の値と表示 JSON（文字列か JsonNode）から */
    static String of(String column, Object display) {
        String fromColumn = plate(column);
        if (fromColumn != null) return fromColumn;
        JsonNode node = node(display);
        return node == null ? null : plate(node.path("plateNo").asText(null));
    }

    private static String plate(String raw) {
        if (raw == null) return null;
        String value = raw.strip();
        return value.isEmpty() || "0".equals(value) ? null : value;
    }

    private static JsonNode node(Object display) {
        if (display == null) return null;
        if (display instanceof JsonNode n) return n;
        try {
            return JSON.readTree(display.toString());
        } catch (Exception unreadable) {
            // 読めない表示 JSON は「表示に車号が無い」と同じ（列が空なら車号なし）。受付は止めない
            return null;
        }
    }
}
