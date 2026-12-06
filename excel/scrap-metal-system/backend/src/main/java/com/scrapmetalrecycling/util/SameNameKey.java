package com.scrapmetalrecycling.util;

import java.text.Normalizer;

/**
 * 開単の同名確認（裁定 227〔仮番〕）の「同じ名前」の 1 か所。
 * 全半角を揃え（NFKC）、空白と法人格（株式会社・有限会社・合同会社・合資会社・合名会社とその略称）を落として比べる。
 * ㈱・（株）は NFKC で (株) になる（㈲・㈾・㈴ も同じ）。前端 {@code utils/sameNameCheck.ts} の {@code sameNameKey} と同じ式。
 */
public final class SameNameKey {

    private static final String FORMS = "\\(株\\)|株式会社|\\(有\\)|有限会社|\\(同\\)|合同会社|\\(資\\)|合資会社|\\(名\\)|合名会社";

    private static final String STRIP = "[\\s]|" + FORMS;

    private static final String SQL_STRIP = "'[[:space:]]|" + FORMS + "'";

    private SameNameKey() {}

    public static String of(String name) {
        if (name == null) return "";
        return Normalizer.normalize(name, Normalizer.Form.NFKC).replaceAll(STRIP, "");
    }

    /** {@link #of} と同じ式の SQL（注解の定数にするので固定の列だけ） */
    public static final String SQL_NAME = "regexp_replace(normalize(c.name, NFKC), " + SQL_STRIP + ", '', 'g')";
    public static final String SQL_FORMER_NAME = "regexp_replace(normalize(fi.former_name, NFKC), " + SQL_STRIP + ", '', 'g')";
}
