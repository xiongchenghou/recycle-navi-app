package com.scrapmetalrecycling.service;

import java.util.ArrayList;
import java.util.List;

/**
 * 品名の翻訳 CSV（列: name_ja,name_en,name_vi,name_zh）の読み取り（純関数）。
 * 日本語名で品目を引き、他の 3 列は空の欄にだけ入れる（上書きしない）のは {@link ProductService#importI18nNames}。
 */
public final class ProductI18nCsv {
    private ProductI18nCsv() {}

    public record Row(String nameJa, String nameEn, String nameVi, String nameZh) {}
    public record Result(int filled, int skipped, int notFound) {}

    static final int MAX_ROWS = 2000;
    static final int MAX_NAME_LENGTH = 200;

    /** 空白だけは null（＝空）。前後の空白と制御文字を落とす。長すぎる名前は取り込めない */
    public static String clean(String raw) {
        if (raw == null) return null;
        String s = raw.replaceAll("\\p{Cntrl}", "").strip();
        if (s.isEmpty()) return null;
        if (s.codePointCount(0, s.length()) > MAX_NAME_LENGTH) {
            throw new IllegalArgumentException("品名が長すぎます（" + MAX_NAME_LENGTH + " 文字まで）");
        }
        return s;
    }

    public static List<Row> parse(String csv) {
        if (csv == null || csv.isBlank()) throw new IllegalArgumentException("CSV が空です");
        List<List<String>> records = records(csv.startsWith("﻿") ? csv.substring(1) : csv);
        if (records.isEmpty()) throw new IllegalArgumentException("CSV が空です");
        List<String> header = records.get(0).stream().map(h -> h.strip().toLowerCase()).toList();
        int ja = header.indexOf("name_ja"), en = header.indexOf("name_en"), vi = header.indexOf("name_vi"), zh = header.indexOf("name_zh");
        if (ja < 0 || en < 0 || vi < 0 || zh < 0) {
            throw new IllegalArgumentException("見出しは name_ja,name_en,name_vi,name_zh の 4 列が必要です");
        }
        if (records.size() - 1 > MAX_ROWS) throw new IllegalArgumentException("行数が多すぎます（" + MAX_ROWS + " 行まで）");
        List<Row> rows = new ArrayList<>();
        for (int i = 1; i < records.size(); i++) {
            List<String> r = records.get(i);
            String name = ja < r.size() ? r.get(ja).strip() : "";
            if (name.isEmpty()) continue; // 空行・日本語名の無い行は数えない
            rows.add(new Row(name, cell(r, en), cell(r, vi), cell(r, zh)));
        }
        return rows;
    }

    private static String cell(List<String> r, int i) { return i < r.size() ? r.get(i) : ""; }

    /** RFC 4180 の最小実装（ダブルクォート・クォート内の改行とカンマ・"" のエスケープ） */
    private static List<List<String>> records(String text) {
        List<List<String>> out = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (quoted) {
                if (c == '"') {
                    if (i + 1 < text.length() && text.charAt(i + 1) == '"') { cur.append('"'); i++; } else quoted = false;
                } else cur.append(c);
            } else if (c == '"') {
                quoted = true;
            } else if (c == ',') {
                row.add(cur.toString()); cur.setLength(0);
            } else if (c == '\n' || c == '\r') {
                if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                row.add(cur.toString()); cur.setLength(0);
                if (!(row.size() == 1 && row.get(0).isEmpty())) out.add(row);
                row = new ArrayList<>();
            } else cur.append(c);
        }
        if (cur.length() > 0 || !row.isEmpty()) { row.add(cur.toString()); out.add(row); }
        return out;
    }
}
