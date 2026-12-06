package com.scrapmetalrecycling.util;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 税理士へ出す経費一覧の「摘要」に書く科目名（システムの科目名 → 日本で通行の勘定科目名）。大王 2026-10-10:
 * 「Excel の叫び方が不足・不正確なものは通行の会計用語に直す。ただし CSV の列構造は一切動かさず、値だけ」。
 *
 * <p>🔴 <b>確信のあるものだけ</b>ここに載せる。税区分（消費税の課税／非課税／軽減税率）が絡み判断に自信が無いもの
 * （飲料代・作業服・LPガス・レターパック 等）は<b>載せない</b>（システム名のまま出す）。対照表と「不確か」の理由は
 * docs/claude-coordination/handoff/1.3-TAX-CSV-NAMING-TABLE-20261010.md。</p>
 */
public final class TaxExpenseAccountNames {
    private TaxExpenseAccountNames() {}

    /** システム科目名 → CSV に書く通行名。順序は報告ページに出す順 */
    public static final Map<String, String> CSV_NAME;
    static {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("配送・運搬費", "運賃");                // Excel 実物も「運賃」。荷造運賃の運賃部分
        m.put("消耗品・工具", "消耗品費");            // 勘定科目は「消耗品費」。「工具」は科目ではない
        m.put("接待・贈答", "交際費");                // 接待・贈答はまとめて交際費
        m.put("税金", "租税公課");                    // 「税金」は科目名ではない（租税公課）
        m.put("産業ゴミ", "産業廃棄物処理費");        // 旧 Excel 表記（行に残っていた場合の保険）
        m.put("産廃ゴミ", "産業廃棄物処理費");        // 同上（7・8 月の Excel 表記）
        CSV_NAME = java.util.Collections.unmodifiableMap(m);
    }

    /** 対応が無ければそのまま返す（null は空文字） */
    public static String forCsv(String systemName) {
        if (systemName == null) return "";
        return CSV_NAME.getOrDefault(systemName.strip(), systemName);
    }

    /** この名前が CSV で別名に置き換わるか */
    public static boolean isRenamed(String systemName) {
        return systemName != null && !forCsv(systemName).equals(systemName);
    }
}
