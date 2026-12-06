package com.scrapmetalrecycling.util;

/**
 * 税理士の仕入記録 CSV に足す<b>客の 7 欄</b>を決める（便6 E-3・裁定 11-1）。
 *
 * <h2>🔴 値は「伝票の控え」を先に見る（裁定 1-1）</h2>
 *
 * <p>控え＝法定台帳 {@code slip_legal_ledger} の行。あれは<b>取引ごとに凍結</b>されていて、
 * あとで顧客主档を直しても動かない —— 税理士へ出す数字が後から変わらないための唯一の担保。</p>
 *
 * <p>控えが空のときだけ主档の<b>現在値</b>で埋め、その事実を
 * 「情報提供状況」欄に <b>{@code 主档現値}</b> と書いて隠さない（裁定 11-1）——
 * 黙って現在値を出すと、税理士は「取引時点の住所」だと思って読む。</p>
 *
 * <h2>⚠️ 郵便番号だけは控えが存在しない</h2>
 *
 * <p>{@code slip_legal_ledger} に郵便番号の欄は無い（古物営業法が要求していないため）。
 * だから郵便番号は<b>常に主档現値</b>で、値が入っていれば必ず「主档現値」の印が付く。</p>
 */
public final class TaxReportCustomerColumns {

    private TaxReportCustomerColumns() {}

    /** 主档の現在値で埋めた欄が 1 つでもあるときに、情報提供状況へ足す印 */
    public static final String MASTER_VALUE_MARK = "主档現値";

    /** 台帳（伝票ごとの控え）。無い便は null を渡す。 */
    public record LedgerSnapshot(String name, String address, String occupation,
                                 String phone, String kind) {}

    /** 主档の現在値。顧客が結び付いていない伝票は null を渡す。 */
    public record MasterValues(String name, String postalCode, String address, String phone,
                               String customerKind) {}

    /** 伝票側（V103 の扣税欄と V42 の顧客区分）。 */
    public record SlipFacts(String customerName, String customerCategory,
                            String infoProvisionStatus, Integer transitionalRate) {}

    /** CSV へ出す 7 欄。順序は裁定 11-1 のまま。 */
    public record Columns(String name, String postalCode, String address, String phone,
                          String occupation, String customerKind, String infoProvision) {}

    public static Columns of(LedgerSnapshot ledger, MasterValues master, SlipFacts slip) {
        boolean usedMaster = false;

        String name = firstNonBlank(ledger == null ? null : ledger.name(),
                slip == null ? null : slip.customerName());
        if (isBlank(name) && master != null && !isBlank(master.name())) {
            name = master.name().trim();
            usedMaster = true;
        }

        // 🔴 郵便番号は台帳に欄が無い。値が在れば必ず主档由来
        String postalCode = master == null ? "" : blankToEmpty(master.postalCode());
        if (!postalCode.isEmpty()) usedMaster = true;

        String address = blankToEmpty(ledger == null ? null : ledger.address());
        if (address.isEmpty() && master != null && !isBlank(master.address())) {
            address = master.address().trim();
            usedMaster = true;
        }

        String phone = blankToEmpty(ledger == null ? null : ledger.phone());
        if (phone.isEmpty() && master != null && !isBlank(master.phone())) {
            phone = master.phone().trim();
            usedMaster = true;
        }

        // ⚠️ 職業は主档に置き場所が無い（平常は集めない・裁定 27）。控えが空なら空のまま
        String occupation = blankToEmpty(ledger == null ? null : ledger.occupation());

        String kind = customerKind(ledger, master, slip);

        return new Columns(blankToEmpty(name), postalCode, address, phone, occupation, kind,
                infoProvision(slip, usedMaster));
    }

    /**
     * 顧客区分。台帳の凍結値 → 伝票の控え（V42）→ 主档、の順で見る。
     *
     * <p>⚠️ <b>推定しない。</b>どこにも無ければ空で出す —— 空欄は「判らない」だが、
     * 適当に「個人」と書くと<b>判ったことにしてしまう</b>（実測で 86.9% が消去法の個人）。</p>
     */
    private static String customerKind(LedgerSnapshot ledger, MasterValues master, SlipFacts slip) {
        String raw = firstNonBlank(
                ledger == null ? null : ledger.kind(),
                slip == null ? null : slip.customerCategory(),
                master == null ? null : master.customerKind());
        if (isBlank(raw)) return "";
        return switch (raw.trim()) {
            case "CORPORATE", "法人" -> "法人";
            case "SOLE_PROPRIETOR", "個人事業主" -> "個人事業主";
            case "INDIVIDUAL", "個人" -> "個人";
            default -> raw.trim();
        };
    }

    /**
     * 情報提供状況。差し引いた便は割合まで書く（税理士が控除額を照合できるように）。
     *
     * <p>🔴 <b>「未提供」と「引いた」は別のこと</b>（裁定 44-3）。当店の都合で引かなかった便も
     * 未提供ではあるので、割合は<b>実際に引いたときだけ</b>足す。</p>
     */
    private static String infoProvision(SlipFacts slip, boolean usedMaster) {
        String base = slip == null ? null : slip.infoProvisionStatus();
        String text = switch (base == null ? "" : base) {
            case "PROVIDED" -> "申告済";
            case "NOT_PROVIDED" -> "未提供";
            case "NOT_APPLICABLE" -> "対象外";
            case "EXCEL" -> "Excel経由・未確認";
            default -> "";
        };
        if ("未提供".equals(text) && slip != null && slip.transitionalRate() != null) {
            text = text + "・経過措置" + slip.transitionalRate() + "%";
        }
        if (!usedMaster) return text;
        return text.isEmpty() ? MASTER_VALUE_MARK : text + "（" + MASTER_VALUE_MARK + "）";
    }

    private static boolean isBlank(String v) { return v == null || v.trim().isEmpty(); }
    /** 仕入先の住所は台帳の凍結値が先・空なら主档の現在値（7 欄の住所と同じ口径。証跡 CSV と預検が使う）。 */
    public static String addressOf(LedgerSnapshot ledger, String masterAddress) {
        String frozen = blankToEmpty(ledger == null ? null : ledger.address());
        return frozen.isEmpty() ? blankToEmpty(masterAddress) : frozen;
    }

    private static String blankToEmpty(String v) { return isBlank(v) ? "" : v.trim(); }
    private static String firstNonBlank(String... values) {
        for (String v : values) if (!isBlank(v)) return v.trim();
        return "";
    }
}
