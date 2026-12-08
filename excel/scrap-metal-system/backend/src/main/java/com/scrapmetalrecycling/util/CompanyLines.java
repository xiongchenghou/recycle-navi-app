package com.scrapmetalrecycling.util;

/**
 * 紙・メールに出す「会社の行」の唯一の組み立て場所（V237〔仮番〕・演示套件）。
 *
 * <p>以前は法定台帳 PDF の頁脚・行情メールの見出し・税理士資料の既定名に、この店の名前と許可番号が
 * コードで書いてあった。デモ環境（架空の会社）でこの店の名前が出ないよう、{@code company_settings}
 * だけから読む。本番の既存行には V237 が今までの文字列をそのまま入れてあるので出力は 1 字も変わらない。</p>
 */
public final class CompanyLines {

    /** 社名がどこにも無いときに出す字。店の名前を推し量って書かない */
    public static final String UNSET = "会社名未設定";

    private CompanyLines() {}

    /**
     * 法定台帳 PDF の頁脚の会社の行（「この頁 n／N 件」の前まで）。
     * 設定の {@code legal_ledger_footer} があればそれ、無ければ社名と 2 つの番号から組む。
     */
    public static String legalLedgerFooter(String footer, String companyName,
                                           String antiqueDealerLicenseNo, String metalScrapNotificationNo) {
        if (notBlank(footer)) return footer;
        StringBuilder b = new StringBuilder(notBlank(companyName) ? companyName.trim() : UNSET);
        boolean antique = notBlank(antiqueDealerLicenseNo);
        if (antique) b.append("　古物商 ").append(antiqueDealerLicenseNo.trim());
        if (notBlank(metalScrapNotificationNo)) {
            b.append(antique ? "／" : "　").append("特定金属くず買受業 ").append(metalScrapNotificationNo.trim());
        }
        return b.toString();
    }

    /** 行情メールの見出しの短い名前: {@code report_brand_name} → 社名 → {@link #UNSET} */
    public static String brandName(String reportBrandName, String companyName) {
        if (notBlank(reportBrandName)) return reportBrandName.trim();
        if (notBlank(companyName)) return companyName.trim();
        return UNSET;
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }
}
