package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;

/**
 * 外場の備考の「よく使う備考」（大王 11-01 改動清单 第二版 第 6 条・D 草稿 AMLUzjtuwgaHBu9hg1eVwr）:
 * PC 開単の備考の▼（{@code RemarkDropdown}）と同じ一覧＝{@code common_remarks} を
 * {@code CommonRemarkMapper.findAllOrderedByFrequency} と同じ順（使った回数 → 最後に使った時）で上から {@value #LIMIT} 件。
 * 返すのは字だけ。読むだけで、使った回数は書かない（数えるのは PC の▼だけ）。
 */
@Service
public class FieldCommonRemarkService {
    public static final String WIRE = "field-common-remarks/1";
    /** 外場の解码器と同じ上限（外場の面板に並べる釦の数） */
    static final int LIMIT = 12;
    /** {@code common_remarks.text} の列幅と同じ */
    static final int MAX_LENGTH = 255;
    private final JdbcTemplate jdbc;

    public FieldCommonRemarkService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional(readOnly = true)
    public Map<String, Object> remarks() {
        var texts = new LinkedHashSet<String>();
        // 空白だけ・同じ字の重複は外場の解码器が丸ごと捨てるので、ここで飛ばす（余分に引いて 12 件を埋める）
        for (String t : jdbc.queryForList("SELECT text FROM common_remarks "
                + "ORDER BY use_count DESC, last_used DESC NULLS LAST LIMIT " + (LIMIT * 4), String.class)) {
            String s = t == null ? "" : t.trim();
            if (s.isEmpty() || s.length() > MAX_LENGTH) continue;
            texts.add(s);
            if (texts.size() == LIMIT) break;
        }
        var reply = new LinkedHashMap<String, Object>();
        reply.put("wireVersion", WIRE);
        reply.put("remarks", new ArrayList<>(texts));
        return reply;
    }
}
