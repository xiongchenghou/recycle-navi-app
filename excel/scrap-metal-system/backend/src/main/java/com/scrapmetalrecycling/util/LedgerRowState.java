package com.scrapmetalrecycling.util;

/**
 * 法定台帳の 1 行に添える「伝票の今の状態」（大王 2026-11-05 問答卡）。
 *
 * <p>🔴 台帳の行は全部残す（消さない・合計から引かない）。読む人が「この行は普通の買取ではない」と
 * 分かるように印を付けるだけ。紙・CSV・Excel・本人確認書は全部この関数を通す（同じ口径）。</p>
 *
 * <p>⚠️ 「Excel 時代・Web 上作廃」は取引の取消ではない: Excel で行った取引の伝票を Web 側で整理した物
 * （10-22 一括作廃 1399 枚が主・大王「不写成交易取消」）。理由の文ではなく<b>経路と状態</b>で決める。</p>
 *
 * <p>判定の語（裁定 83）・法の判定には関わらない。普通の買取（印刷済・台帳確定の仕入）は印なし＝{@code null}。</p>
 */
public final class LedgerRowState {

    public static final String DELETED = "伝票削除済";
    public static final String VOID = "作廃";
    public static final String EXCEL_ERA_VOID = "Excel 時代・Web 上作廃";
    public static final String UNPRINTED = "未印刷";
    public static final String SALE = "売却";

    /**
     * 台帳の読み手が SELECT に足す断片。伝票が無ければ両方 NULL（＝{@link #DELETED}）。
     * 列の値が空の古い伝票は SAVED／仕入として読む（{@code SlipLegalLedgerService.gapBreakdown} と同じ）。
     */
    public static final String COLUMNS =
            "(SELECT COALESCE(s.status, 'SAVED') FROM slips s WHERE s.id = slip_legal_ledger.slip_id) AS slip_status,"
                    + " (SELECT COALESCE(s.slip_type, 'PURCHASE') FROM slips s WHERE s.id = slip_legal_ledger.slip_id) AS slip_type";

    private LedgerRowState() {}

    /**
     * @param slipStatus {@link #COLUMNS} の slip_status（NULL＝伝票が残っていない）
     * @param slipType   {@link #COLUMNS} の slip_type
     * @param origin     台帳の経路（EXCEL／WEB）
     * @return 印の文字。普通の買取は {@code null}
     */
    public static String label(String slipStatus, String slipType, String origin) {
        if (slipStatus == null) return DELETED;
        String state = switch (slipStatus) {
            case "VOID" -> "EXCEL".equals(origin) ? EXCEL_ERA_VOID : VOID;
            case "SAVED" -> UNPRINTED;
            default -> null;
        };
        if (!"SALE".equals(slipType)) return state;
        return state == null ? SALE : SALE + "・" + state;
    }

    /** 台帳の 1 行（SELECT に {@link #COLUMNS} と origin を足した物）から */
    public static String of(java.util.Map<String, Object> row) {
        return label(text(row.get("slip_status")), text(row.get("slip_type")), text(row.get("origin")));
    }

    private static String text(Object v) {
        return v == null ? null : v.toString();
    }
}
