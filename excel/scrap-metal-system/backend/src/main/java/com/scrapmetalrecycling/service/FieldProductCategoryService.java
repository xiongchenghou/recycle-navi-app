package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 外場の品目選びの大分類（大王 2026-11-01 問答卡・裁定 162〔仮番〕の「12 大分類を書き込み」を覆す）:
 * 分類の名前と並びは PC の商品管理と同じ＝有効な {@code product_categories} を {@code display_order → id} の順
 * （{@code utils/productBoard.ts} の {@code buildBoardGroups} と同じ並べ方）。PC で名前や順を変えれば外場もそのまま変わる。
 * 返すのは名前と色だけ（色は {@code #rrggbb} でなければ空＝外場の色板で補う）。品目の振り分けは外場が catalog の分類名で行う。
 */
@Service
public class FieldProductCategoryService {
    public static final String WIRE = "field-product-categories/1";
    /** 外場の解码器と同じ上限（分類がそれより多い主档は想定しない） */
    static final int LIMIT = 64;
    private static final Pattern HEX = Pattern.compile("#[0-9a-fA-F]{6}");
    private final JdbcTemplate jdbc;

    public FieldProductCategoryService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional(readOnly = true)
    public Map<String, Object> categories() {
        List<Object> list = new ArrayList<>();
        for (var r : jdbc.queryForList("SELECT name, color FROM product_categories WHERE is_active = TRUE "
                + "ORDER BY COALESCE(display_order, 0), id LIMIT " + LIMIT)) {
            String name = r.get("name") == null ? "" : r.get("name").toString().trim();
            if (name.isEmpty()) continue;
            String color = r.get("color") == null ? null : r.get("color").toString().trim();
            list.add(item(name, color != null && HEX.matcher(color).matches() ? color.toLowerCase() : ""));
        }
        var reply = new LinkedHashMap<String, Object>();
        reply.put("wireVersion", WIRE);
        reply.put("categories", list);
        return reply;
    }

    /** 1 件。鍵はこの 2 つだけ（外場の解码器が厳密に比べる） */
    static Map<String, Object> item(String name, String color) {
        var m = new LinkedHashMap<String, Object>();
        m.put("name", name); m.put("color", color);
        return m;
    }
}
