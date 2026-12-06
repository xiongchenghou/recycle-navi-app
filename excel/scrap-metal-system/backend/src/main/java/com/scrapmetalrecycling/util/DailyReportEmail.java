package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * 営業日報の HTML メール（大王 2026-10-22・草稿 v2 WUhQhro6dbYASLZxPT49MD・A PASS）。
 *
 * <p>表と行内スタイルだけ（JS・外部 CSS・画像なし）。柱は表の枡で描く（Outlook の Word エンジンでも 8px に収まるよう
 * {@code mso-line-height-rule:exactly}）。外側は Outlook だけ 600 幅の表で包む。件名が結論、本文の頭は見えない予告文。</p>
 *
 * <p>数字は {@link DailyReportSlackCard.Report}（Slack カードと同じ口径）と {@link Extras}（メールだけが使う数字）から取る。
 * 取れなかった数字は null のまま —— その欄を出さないか「—」にする。0 と偽らない（裁定 98）。</p>
 */
public final class DailyReportEmail {

    private DailyReportEmail() {}

    static final String BUY = "#0071e3";
    static final String SALE = "#ff7900";
    static final String GREY = "#86868b";
    static final String UP = "#1a7f37";
    static final String DOWN = "#c9372c";
    static final int TOP_CATEGORIES = 5;
    static final int VOID_LIST = 5;

    private static final String F = "font-family:-apple-system,BlinkMacSystemFont,'Hiragino Sans',Meiryo,'Yu Gothic',sans-serif;";
    private static final String BARTD = "font-size:1px;line-height:8px;mso-line-height-rule:exactly;";

    /** 作廃した伝票 1 枚（要確認に番号・金額・理由で並べる）。 */
    public record VoidedSlip(Integer slipNo, BigDecimal amount, String reason) {}

    /**
     * メールだけが使う数字。どれも null ＝ 取れなかった。
     *
     * @param purchaseWeightLastWeek 先週同曜・同時刻までの仕入正味重量
     * @param slipsLastWeek          先週同曜・同時刻までの伝票枚数（仕入＋販売）
     * @param monthTarget            今月の仕入目標（設定が無ければ null ＝ 先月同日比だけ出す・Q1）
     * @param businessDays           今月これまでに伝票のあった日数
     * @param businessDaysLastMonth  先月に伝票のあった日数（目標の按分の物差し）
     * @param newThisMonth           今月の新規客
     * @param saleReceipts           販売の入金（その日に記録された入金）
     * @param payLaterOverdue        約定日を過ぎた後日払い
     * @param voidedSlips            その日の取引で作廃済みの伝票（番号順・最大 {@value #VOID_LIST} 枚を出す）
     */
    public record Extras(BigDecimal purchaseWeightLastWeek, Integer slipsLastWeek, BigDecimal monthTarget,
                         Integer businessDays, Integer businessDaysLastMonth, Integer newThisMonth,
                         DailyReportSlackCard.Side saleReceipts, DailyReportSlackCard.Side payLaterOverdue,
                         List<VoidedSlip> voidedSlips) {
        public static Extras none() {
            return new Extras(null, null, null, null, null, null, null, null, null);
        }
    }

    /** 件名＝結論：「【営業日報】10/21（水）仕入 ¥3,412,560（先週比 +11.8%）締め済」。 */
    public static String subject(DailyReportSlackCard.Report r) {
        StringBuilder sb = new StringBuilder("【営業日報】").append(DailyReportSlackCard.dateLabel(r.date()));
        if (r.purchase() != null) {
            sb.append(" 仕入 ").append(yen(r.purchase().amount()));
            String p = pct(r.purchase().amount(), r.purchaseLastWeek());
            if (p != null) sb.append("（先週比 ").append(p).append("）");
        }
        sb.append(r.closed() ? " 締め済" : " 未締め");
        return sb.toString();
    }

    /** 受信一覧に出る予告文：「販売 ¥2,986,300・伝票 50 件・要確認 3 件」。 */
    static String preheader(DailyReportSlackCard.Report r, Extras x) {
        List<String> p = new ArrayList<>();
        if (r.sale() != null) p.add("販売 " + yen(r.sale().amount()));
        Integer slips = slips(r);
        if (slips != null) p.add("伝票 " + slips + " 件");
        p.add("要確認 " + alerts(r, x).size() + " 件");
        return String.join("・", p);
    }

    public static String html(DailyReportSlackCard.Report r, Extras x) {
        if (x == null) x = Extras.none();
        List<String[]> alerts = alerts(r, x);
        StringBuilder b = new StringBuilder(12_000);
        b.append("<!DOCTYPE html><html lang=\"ja\"><head><meta charset=\"UTF-8\">")
                .append("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head>")
                .append("<body style=\"margin:0;padding:0;background:#f5f5f7;\">");
        b.append("<div style=\"display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;\">")
                .append(esc(preheader(r, x))).append("</div>");
        b.append("<!--[if mso]><table role=\"presentation\" width=\"600\" align=\"center\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr><td><![endif]-->");
        b.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"max-width:600px;background:#f5f5f7;\">");
        b.append("<tr><td><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>").append(head(r)).append("</tr></table></td></tr>");
        b.append(kpis(r, x));
        b.append(month(r, x));
        b.append(sectionHead("要確認", alerts.isEmpty() ? "なし" : alerts.size() + " 件"));
        for (String[] a : alerts) b.append(alertRow(a[0], a[1]));
        b.append(categories(r));
        b.append(visitors(r, x));
        b.append(money(r, x));
        b.append("<tr><td style=\"").append(F).append("padding:18px 16px 20px;font-size:11px;color:#8e8e93;line-height:1.6;\">")
                .append("金額は税込（実際に動いた金額）・重量は正味・作廃伝票とテスト伝票は含みません。<br>")
                .append(r.closed() ? "このメールは日結の後に自動で送っています。" : "日結を締めると「締め済」の版をもう 1 通送ります。")
                .append("</td></tr>");
        b.append("</table><!--[if mso]></td></tr></table><![endif]--></body></html>");
        return b.toString();
    }

    // ── 部品 ──

    private static String head(DailyReportSlackCard.Report r) {
        LocalDate d = r.date();
        String date = d.getYear() + "年" + d.getMonthValue() + "月" + d.getDayOfMonth() + "日（"
                + d.getDayOfWeek().getDisplayName(java.time.format.TextStyle.SHORT, Locale.JAPAN) + "）";
        if (r.closed()) {
            String at = r.asOf() == null ? "" : " " + two(r.asOf().getHour()) + ":" + two(r.asOf().getMinute());
            return "<td style=\"" + F + "padding:14px 16px;background:#1d1d1f;color:#ffffff;\"><div style=\"font-size:12px;color:#c7c7cc;\">営業日報</div>"
                    + "<div style=\"font-size:19px;font-weight:700;\">" + date + "</div></td>"
                    + "<td align=\"right\" style=\"" + F + "padding:14px 16px;background:#1d1d1f;\"><span style=\"display:inline-block;background:" + UP
                    + ";color:#ffffff;font-size:12px;font-weight:700;padding:3px 10px;border-radius:12px;\">締め済" + at + "</span></td>";
        }
        String at = r.asOf() == null ? "" : "（" + two(r.asOf().getHour()) + ":" + two(r.asOf().getMinute()) + " 時点）";
        return "<td style=\"" + F + "padding:14px 16px;background:" + DOWN + ";color:#ffffff;\"><div style=\"font-size:12px;color:#ffd9d6;\">営業日報" + at + "</div>"
                + "<div style=\"font-size:19px;font-weight:700;\">" + date + "</div></td>"
                + "<td align=\"right\" style=\"" + F + "padding:14px 16px;background:" + DOWN + ";\"><span style=\"display:inline-block;background:#ffffff;color:" + DOWN
                + ";font-size:12px;font-weight:800;padding:3px 10px;border-radius:12px;\">未締め</span></td>";
    }

    private static String kpis(DailyReportSlackCard.Report r, Extras x) {
        String dow = r.date().getDayOfWeek().getDisplayName(java.time.format.TextStyle.FULL, Locale.JAPAN);
        String label = "先週" + dow + "比";
        String buy = big("仕入金額", r.purchase() == null ? "—" : yen(r.purchase().amount()),
                r.purchase() == null ? "" : delta(r.purchase().amount(), r.purchaseLastWeek(), label), BUY);
        String sale = big("販売金額", r.sale() == null ? "—" : yen(r.sale().amount()),
                r.sale() == null ? "" : delta(r.sale().amount(), r.saleLastWeek(), label), SALE);
        Integer slips = slips(r);
        String slipSub = r.purchase() == null || r.sale() == null ? ""
                : "<span style=\"color:#6e6e73;\">仕入 " + nzi(r.purchase().count()) + "・販売 " + nzi(r.sale().count()) + "</span> "
                + delta(slips == null ? null : BigDecimal.valueOf(slips),
                        x.slipsLastWeek() == null ? null : BigDecimal.valueOf(x.slipsLastWeek()), "");
        String count = big("伝票", slips == null ? "—" : slips + "<span style=\"font-size:15px;\"> 件</span>", slipSub, GREY);
        String weight = big("仕入重量（正味）", r.purchaseWeightKg() == null ? "—" : kg(r.purchaseWeightKg()),
                r.purchaseWeightKg() == null ? "" : delta(r.purchaseWeightKg(), x.purchaseWeightLastWeek(), label), GREY);
        return "<tr><td style=\"padding:10px 10px 0;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"6\" border=\"0\">"
                + "<tr>" + buy + sale + "</tr><tr>" + count + weight + "</tr></table></td></tr>";
    }

    private static String big(String label, String value, String sub, String color) {
        return "<td width=\"50%\" valign=\"top\" style=\"padding:10px 12px 12px;border-top:3px solid " + color + ";background:#ffffff;\">"
                + "<div style=\"" + F + "font-size:12px;color:#6e6e73;\">" + label + "</div>"
                + "<div style=\"" + F + "font-size:24px;line-height:1.25;font-weight:700;color:#1d1d1f;letter-spacing:-0.3px;\">" + value + "</div>"
                + "<div style=\"" + F + "font-size:12px;line-height:1.5;\">" + sub + "</div></td>";
    }

    /**
     * 今月の仕入。目標があれば進み（%）と柱、営業日の進みと比べた判定（先月の営業日数で按分した目安）。
     * 目標が無ければ今月累計と先月同日比だけ（Q1）。
     */
    private static String month(DailyReportSlackCard.Report r, Extras x) {
        if (r.monthPurchase() == null) return "";
        LocalDate d = r.date();
        StringBuilder in = new StringBuilder();
        in.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr><td style=\"").append(F)
                .append("font-size:12px;color:#6e6e73;\">今月の仕入（").append(d.getMonthValue()).append("/1〜").append(d.getDayOfMonth())
                .append("）</td><td align=\"right\" style=\"").append(F).append("font-size:12px;color:#6e6e73;\">")
                .append(x.monthTarget() == null ? "目標 未設定" : "目標 " + yen(x.monthTarget())).append("</td></tr></table>");
        BigDecimal progress = progress(r.monthPurchase(), x.monthTarget());
        in.append("<div style=\"").append(F).append("font-size:20px;font-weight:700;color:#1d1d1f;margin:2px 0 6px;\">").append(yen(r.monthPurchase()));
        if (progress != null) {
            in.append(" <span style=\"font-size:13px;color:").append(BUY).append(";\">").append(one(progress)).append("%</span>");
        }
        in.append("</div>");
        if (progress != null) in.append(bar(progress.doubleValue(), BUY));
        List<String> line = new ArrayList<>();
        if (x.businessDays() != null) {
            String days = "営業日 " + x.businessDays() + " 日目";
            if (x.businessDaysLastMonth() != null && x.businessDaysLastMonth() > 0) days += "（先月は " + x.businessDaysLastMonth() + " 日）";
            line.add(days);
        }
        String pace = pace(progress, x.businessDays(), x.businessDaysLastMonth());
        if (pace != null) line.add("→ " + pace);
        String cmp = delta(r.monthPurchase(), r.lastMonthSamePeriod(), "");
        if (!cmp.isEmpty()) line.add("先月同日比 " + cmp);
        if (!line.isEmpty()) {
            in.append("<div style=\"").append(F).append("font-size:12px;color:#3a3a3c;margin-top:6px;\">").append(String.join("　", line)).append("</div>");
        }
        return "<tr><td style=\"padding:8px 16px 4px;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:#ffffff;\"><tr><td style=\"padding:10px 12px;\">"
                + in + "</td></tr></table></td></tr>";
    }

    /** 目標に対する今月累計の %（目標が無い・0 以下なら null）。 */
    static BigDecimal progress(BigDecimal month, BigDecimal target) {
        if (month == null || target == null || target.signum() <= 0) return null;
        return month.multiply(BigDecimal.valueOf(100)).divide(target, 1, RoundingMode.HALF_UP);
    }

    /**
     * 目標の進みを営業日の進みと比べる（目安＝今月の営業日 ÷ 先月の営業日数）。差が ±5 ポイント以内なら「ほぼ予定どおり」。
     * 材料が欠ければ null（判定を作らない）。
     */
    static String pace(BigDecimal progress, Integer days, Integer daysLastMonth) {
        if (progress == null || days == null || daysLastMonth == null || daysLastMonth <= 0) return null;
        double expected = Math.min(100.0, days * 100.0 / daysLastMonth);
        double gap = progress.doubleValue() - expected;
        if (gap > 5) return "<b style=\"color:" + UP + ";\">予定より先行</b>";
        if (gap < -5) return "<b style=\"color:" + DOWN + ";\">予定より遅れ</b>";
        return "<b style=\"color:" + UP + ";\">ほぼ予定どおり</b>";
    }

    /** 要確認の行（見出し・中身）。何も無ければ空。 */
    static List<String[]> alerts(DailyReportSlackCard.Report r, Extras x) {
        List<String[]> out = new ArrayList<>();
        if (!r.closed()) out.add(new String[] {"日結がまだです", "現金の数字は未確認です。締めると「締め済」版を送り直します"});
        if (r.idCheck() != null && r.idCheck().actionNeeded() > 0) {
            out.add(new String[] {"本人確認 要対応 " + r.idCheck().actionNeeded() + " 件", "対象 " + r.idCheck().applicable() + " 件のうち"});
        }
        if (r.voided() != null && r.voided() > 0) {
            List<String> v = new ArrayList<>();
            List<VoidedSlip> list = x.voidedSlips() == null ? List.of() : x.voidedSlips();
            for (VoidedSlip s : list.subList(0, Math.min(VOID_LIST, list.size()))) {
                String one = "No." + (s.slipNo() == null ? "—" : s.slipNo()) + " " + (s.amount() == null ? "—" : yen(s.amount()));
                if (s.reason() != null && !s.reason().isBlank()) one += "（理由: " + esc(s.reason().strip()) + "）";
                v.add(one);
            }
            if (list.size() > VOID_LIST) v.add("ほか " + (list.size() - VOID_LIST) + " 件");
            out.add(new String[] {"作廃 " + r.voided() + " 件", String.join("・", v)});
        }
        if (r.forcedPrint() != null && r.forcedPrint() > 0) {
            out.add(new String[] {"強制印刷（署名なし） " + r.forcedPrint() + " 件", "客の署名が無いまま印刷した伝票です"});
        }
        if (r.savedUnprinted() != null && r.savedUnprinted() > 0) {
            out.add(new String[] {"保存したまま未印刷 " + r.savedUnprinted() + " 件", "伝票入力の画面に残っています"});
        }
        if (x.payLaterOverdue() != null && nzi(x.payLaterOverdue().count()) > 0) {
            out.add(new String[] {"後日払い 期限超過 " + x.payLaterOverdue().count() + " 件", yen(x.payLaterOverdue().amount())});
        }
        if (r.notifySent() != null && r.notifyTotal() != null && r.notifySent() < r.notifyTotal()) {
            out.add(new String[] {"伝票通知 " + r.notifySent() + "/" + r.notifyTotal() + " 送信済", "Slack に届いていない伝票があります"});
        }
        return out;
    }

    private static String alertRow(String title, String detail) {
        return "<tr><td style=\"padding:6px 16px 0;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>"
                + "<td width=\"4\" bgcolor=\"#e0a100\" style=\"background:#e0a100;\">&nbsp;</td>"
                + "<td style=\"" + F + "padding:6px 10px;background:#fff8e1;font-size:13px;color:#1d1d1f;\"><b>" + title + "</b>"
                + (detail == null || detail.isEmpty() ? "" : "<br><span style=\"color:#5a5a5e;font-size:12px;\">" + detail + "</span>")
                + "</td></tr></table></td></tr>";
    }

    private static String categories(DailyReportSlackCard.Report r) {
        if (r.categories() == null || r.categories().isEmpty()) return "";
        List<DailyReportSlackCard.Category> top = r.categories().subList(0, Math.min(TOP_CATEGORIES, r.categories().size()));
        BigDecimal max = top.get(0).amount();
        StringBuilder b = new StringBuilder(sectionHead("仕入の品目 上位 " + top.size(), "金額の多い順"));
        int i = 1;
        for (DailyReportSlackCard.Category c : top) {
            double w = max == null || max.signum() <= 0 || c.amount() == null ? 0
                    : c.amount().doubleValue() * 100 / max.doubleValue();
            String avg = c.amount() == null || c.weightKg() == null || c.weightKg().signum() <= 0 ? ""
                    : "平均 " + yen(c.amount().divide(c.weightKg(), 0, RoundingMode.HALF_UP)) + "/kg";
            b.append("<tr><td style=\"padding:6px 16px 2px;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>")
                    .append("<td style=\"").append(F).append("font-size:13px;color:#1d1d1f;\">").append(i++).append(". ").append(esc(c.name())).append("</td>")
                    .append("<td align=\"right\" style=\"").append(F).append("font-size:13px;font-weight:600;color:#1d1d1f;white-space:nowrap;\">").append(yen(c.amount())).append("</td></tr>")
                    .append("<tr><td colspan=\"2\" style=\"padding:3px 0 0;\">").append(bar(w, BUY)).append("</td></tr>")
                    .append("<tr><td style=\"").append(F).append("font-size:11.5px;color:#6e6e73;padding-top:2px;\">")
                    .append(c.weightKg() == null ? "" : "正味 " + kg(c.weightKg())).append("</td>")
                    .append("<td align=\"right\" style=\"").append(F).append("font-size:11.5px;color:#6e6e73;padding-top:2px;\">").append(avg).append("</td></tr></table></td></tr>");
        }
        return b.toString();
    }

    private static String visitors(DailyReportSlackCard.Report r, Extras x) {
        if (r.visitors() == null) return "";
        StringBuilder rows = new StringBuilder();
        rows.append(kv("来店", r.visitors() + " 組", ""));
        if (r.newVisitors() != null) {
            rows.append(kv("うち 新規", r.newVisitors() + " 人",
                    x.newThisMonth() == null ? "" : "<span style=\"color:#6e6e73;font-weight:400;\">（今月 " + x.newThisMonth() + " 人）</span>"));
            rows.append(kv("うち リピート", (r.visitors() - r.newVisitors()) + " 組", ""));
        }
        if (r.individual() != null) {
            rows.append(kv("個人・法人・個人事業主", r.individual() + "・" + nzi(r.corporate()) + "・" + nzi(r.other()),
                    nzi(r.unregistered()) > 0 ? "<span style=\"color:#6e6e73;font-weight:400;\">（未登録 " + r.unregistered() + "）</span>" : ""));
        }
        return sectionHead("来店", "") + "<tr><td style=\"padding:4px 16px;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\">"
                + rows + "</table></td></tr>";
    }

    private static String money(DailyReportSlackCard.Report r, Extras x) {
        StringBuilder rows = new StringBuilder();
        String grey = "<span style=\"color:#6e6e73;font-weight:400;\"> ";
        if (r.cashPaid() != null) {
            rows.append(kv("現金で払った額（実付額）", yen(r.cashPaid().amount()),
                    r.closed() ? grey + nzi(r.cashPaid().count()) + "件</span>" : "<span style=\"color:" + DOWN + ";font-weight:400;\"> 未確認</span>"));
        }
        if (r.otherPaid() != null) rows.append(kv("振込・月結・後日払い", yen(r.otherPaid().amount()), grey + nzi(r.otherPaid().count()) + "件</span>"));
        if (x.saleReceipts() != null) rows.append(kv("販売の入金", yen(x.saleReceipts().amount()), grey + nzi(x.saleReceipts().count()) + "件</span>"));
        if (r.closing() != null) {
            if (r.closing().closed()) {
                String diff = r.closing().difference() == null ? "" : "・差額 " + yen(r.closing().difference());
                String by = r.closing().closedBy() == null ? "" : grey + esc(r.closing().closedBy()) + "</span>";
                rows.append(kv("日結", "<span style=\"color:" + UP + ";\">締め済" + diff + "</span>", by));
            } else {
                rows.append(kv("日結", "<span style=\"color:" + DOWN + ";\">未締め</span>", ""));
            }
        }
        if (r.payLaterOpen() != null) rows.append(kv("後日払い 未払い", yen(r.payLaterOpen().amount()), grey + nzi(r.payLaterOpen().count()) + "件</span>"));
        if (rows.isEmpty()) return "";
        return sectionHead("お金", "") + "<tr><td style=\"padding:4px 16px;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\">"
                + rows + "</table></td></tr>";
    }

    private static String sectionHead(String title, String right) {
        return "<tr><td style=\"padding:20px 16px 6px;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>"
                + "<td style=\"" + F + "font-size:15px;font-weight:700;color:#1d1d1f;border-bottom:1px solid #d2d2d7;padding-bottom:4px;\">" + title + "</td>"
                + "<td align=\"right\" style=\"" + F + "font-size:12px;color:#6e6e73;border-bottom:1px solid #d2d2d7;padding-bottom:4px;\">" + right + "</td>"
                + "</tr></table></td></tr>";
    }

    private static String kv(String k, String v, String extra) {
        return "<tr><td style=\"" + F + "font-size:13px;color:#3a3a3c;padding:5px 0;border-bottom:1px solid #f0f0f2;\">" + k + "</td>"
                + "<td align=\"right\" style=\"" + F + "font-size:13px;font-weight:600;color:#1d1d1f;padding:5px 0;border-bottom:1px solid #f0f0f2;white-space:nowrap;\">"
                + v + extra + "</td></tr>";
    }

    /** 柱（％は 0〜100 に丸める・最低 1% は描く）。 */
    static String bar(double pct, String color) {
        long w = Math.max(1, Math.min(100, Math.round(pct)));
        String rest = w >= 100 ? "" : "<td height=\"8\" bgcolor=\"#ececf0\" style=\"background:#ececf0;" + BARTD + "\">&nbsp;</td>";
        return "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>"
                + "<td width=\"" + w + "%\" height=\"8\" bgcolor=\"" + color + "\" style=\"background:" + color + ";" + BARTD + "\">&nbsp;</td>"
                + rest + "</tr></table>";
    }

    /** 「▲ 11.8% 先週水曜比」（比べる相手が無い・0 なら空）。 */
    static String delta(BigDecimal now, BigDecimal before, String label) {
        if (now == null || before == null || before.signum() == 0) return "";
        BigDecimal p = now.subtract(before).multiply(BigDecimal.valueOf(100)).divide(before.abs(), 1, RoundingMode.HALF_UP);
        boolean up = p.signum() >= 0;
        return "<span style=\"color:" + (up ? UP : DOWN) + ";font-weight:600;\">" + (up ? "▲" : "▼") + " " + p.abs().toPlainString() + "%</span>"
                + (label.isEmpty() ? "" : "<span style=\"color:#6e6e73;\"> " + label + "</span>");
    }

    /** 件名用の符号つき %（「+11.8%」）。比べる相手が無い・0 なら null。 */
    static String pct(BigDecimal now, BigDecimal before) {
        if (now == null || before == null || before.signum() == 0) return null;
        BigDecimal p = now.subtract(before).multiply(BigDecimal.valueOf(100)).divide(before.abs(), 1, RoundingMode.HALF_UP);
        return DailyReportSlackCard.signedPct(p);
    }

    private static Integer slips(DailyReportSlackCard.Report r) {
        if (r.purchase() == null || r.sale() == null) return null;
        return nzi(r.purchase().count()) + nzi(r.sale().count());
    }

    static String kg(BigDecimal kg) {
        return new DecimalFormat("#,##0.0", DecimalFormatSymbols.getInstance(Locale.JAPAN)).format(kg) + " kg";
    }

    private static String yen(BigDecimal v) {
        return v == null ? "—" : DailyReportSlackCard.yen(v);
    }

    private static String one(BigDecimal v) {
        return v.setScale(1, RoundingMode.HALF_UP).toPlainString();
    }

    private static String two(int v) {
        return v < 10 ? "0" + v : String.valueOf(v);
    }

    private static int nzi(Integer v) { return v == null ? 0 : v; }

    /** 客名・分類名・作廃理由は利用者が打った文字なので必ず逃がす。 */
    static String esc(String s) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder(s.length());
        for (char c : s.toCharArray()) {
            switch (c) {
                case '<' -> b.append("&lt;");
                case '>' -> b.append("&gt;");
                case '&' -> b.append("&amp;");
                case '"' -> b.append("&quot;");
                case '\'' -> b.append("&#39;");
                default -> b.append(c);
            }
        }
        return b.toString();
    }
}
