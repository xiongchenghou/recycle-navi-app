package com.scrapmetalrecycling.util;

import java.util.regex.Pattern;

/**
 * 証件 OCR の氏名から、氏名でない物を落とす（2026-10-27 大王・車号 2618 の実例）。
 *
 * <p>免許証は氏名と生年月日が<b>同じ行</b>に刷ってあり（{@code 氏名 山田太郎 昭和50年01月01日生}）、
 * 枠線は縦棒として読まれる。本番では氏名が {@code |XXXX XXX XXXXX 平成XX年XX月XX日生}（32 字）で保存され、
 * 伝票・台帳・iPad の確認頁へそのまま載った。</p>
 *
 * <p>🔴 <b>推測して埋めない</b>: 前後の区切り記号と、末尾の「…年…月…日生」だけを外す。
 * 文字の置き換え・姓名の並べ替えはしない。残りが空なら null（読めなかった扱い）。</p>
 */
public final class IdDocumentNameCleaner {

    private IdDocumentNameCleaner() {
    }

    /** 枠線・区切りとして読まれる記号（氏名に現れない物だけ）。 */
    private static final String EDGE = "[\\s　|｜¦│┃\\[\\]【】「」:：;；_＿]+";
    private static final Pattern LEADING = Pattern.compile("^" + EDGE, Pattern.UNICODE_CHARACTER_CLASS);
    private static final Pattern TRAILING = Pattern.compile(EDGE + "$", Pattern.UNICODE_CHARACTER_CLASS);
    /** 末尾の生年月日（和暦・略号・西暦。「生」は有っても無くても・後ろに枠の「)」が付いた物も）。 */
    private static final Pattern TRAILING_BIRTH = Pattern.compile(
            "[\\s　|｜]*(?:明治|大正|昭和|平成|令和|[MTSHR]\\.?)?\\s*(?:元|[0-9０-９]{1,4})\\s*年\\s*[0-9０-９]{1,2}\\s*月\\s*[0-9０-９]{1,2}\\s*日\\s*生?[\\s　)）|｜]*$", Pattern.UNICODE_CHARACTER_CLASS);

    public static String clean(String name) {
        if (name == null) return null;
        String value = TRAILING_BIRTH.matcher(name.strip()).replaceFirst("");
        // 全角空白 U+3000 は Java の \\s に入らないので字類へ明示し、最後に strip() でも落とす（A 審 #1167）
        value = TRAILING.matcher(LEADING.matcher(value).replaceFirst("")).replaceFirst("").strip();
        return value.isEmpty() ? null : value;
    }
}
