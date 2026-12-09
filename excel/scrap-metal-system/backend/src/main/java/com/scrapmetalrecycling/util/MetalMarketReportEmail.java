package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.MetalMarketReport.Action;
import com.scrapmetalrecycling.util.MetalMarketReport.FlashKind;
import com.scrapmetalrecycling.util.MetalMarketReport.FlashReport;
import com.scrapmetalrecycling.util.MetalMarketReport.GroupShare;
import com.scrapmetalrecycling.util.MetalMarketReport.Move;
import com.scrapmetalrecycling.util.MetalMarketReport.Point;
import com.scrapmetalrecycling.util.MetalMarketReport.Ref;
import com.scrapmetalrecycling.util.MetalMarketReport.Suggestion;
import com.scrapmetalrecycling.util.MetalMarketReport.Weekly;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.time.temporal.IsoFields;
import java.util.List;

import static com.scrapmetalrecycling.util.DailyReportEmail.esc;
import static com.scrapmetalrecycling.util.MetalMarketReport.arrowPct;
import static com.scrapmetalrecycling.util.MetalMarketReport.md;
import static com.scrapmetalrecycling.util.MetalMarketReport.yen;

/**
 * 金属行情の周报・快报の HTML メール（大王 2026-10-31 草稿 7asd8Ak7d6UrRz6xnqD77m「照这版开发」）。全文中国語。
 *
 * <p>営業日報（{@link DailyReportEmail}）と同じ作法: 表と行内スタイルだけ・JS／外部 CSS／画像なし・柱は表の枡・
 * 外側は Outlook だけ 600 幅の表・件名が結論・本文の頭は見えない予告文。値は必ず {@link DailyReportEmail#esc} を通す。
 * 涨は赤・跌は緑（中国の習慣・草稿どおり）。</p>
 */
public final class MetalMarketReportEmail {

    private MetalMarketReportEmail() {}

    static final String PAGE = "#eef1f4";
    static final String PAPER = "#ffffff";
    static final String INK = "#14202b";
    static final String MUTED = "#5b6875";
    static final String LINE = "#dde3e9";
    static final String SOFT = "#f5f7f9";
    static final String NAVY = "#13314f";
    static final String NAVY_SUB = "#b9c8d8";
    static final String COPPER = "#b05a2a";
    static final String COPPER_TINT = "#e3c3ae";
    static final String ALU = "#5f7286";
    static final String ALU_TINT = "#c9d2dc";
    static final String FX = "#3d5a80";
    static final String FX_TINT = "#c3cfdf";
    static final String UP = "#c8372d";
    static final String UP_SOFT = "#fbe7e5";
    static final String DOWN = "#1f8a5b";
    static final String DOWN_SOFT = "#e2f3ea";
    static final String WARN = "#a86a12";
    static final String WARN_SOFT = "#fbf1df";

    private static final String F = "font-family:'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Noto Sans SC',-apple-system,BlinkMacSystemFont,sans-serif;";
    private static final String N = "font-variant-numeric:tabular-nums;";
    private static final int SPARK_H = 56;

    // ───────────── 周报 ─────────────

    public static String weeklyPlain(Weekly w) {
        StringBuilder sb = new StringBuilder();
        sb.append(w.subject()).append("\n\n").append(w.title()).append("\n").append(w.verdict()).append("\n\n");
        sb.append("【核心行情】\n");
        sb.append("铜 JX 建値 ").append(yen(w.jx().now())).append("/kg（本周 ").append(arrowPct(w.jx().weekPct())).append("）\n");
        if (w.cuUsd().now() != null) sb.append("LME 铜 $").append(perTon(w.cuUsd().now())).append("/吨（").append(arrowPct(w.cuUsd().weekPct())).append("）\n");
        if (w.alYen().now() != null) sb.append("铝 LME 折日元 ").append(yen(w.alYen().now())).append("/kg（本周 ").append(arrowPct(w.alYen().weekPct())).append("）\n");
        if (w.fx().now() != null) sb.append("美元/日元 ").append(fx(w.fx().now())).append("\n");
        sb.append("\n【收货价建议】\n");
        for (Suggestion s : w.suggestions()) {
            sb.append(s.productName()).append("　现 ").append(yen(s.current())).append("　").append(actionText(s)).append("\n");
        }
        sb.append("\n【市场分析】\n");
        for (String a : w.analysis()) sb.append("・").append(a).append("\n");
        sb.append("\n【库存与出货】\n").append(w.inventory()).append("\n");
        return sb.toString();
    }

    public static String weeklyHtml(Weekly w, String appUrl, String brand) {
        StringBuilder b = new StringBuilder(24_000);
        open(b, preheader(w));
        int week = w.asOf().get(IsoFields.WEEK_OF_WEEK_BASED_YEAR);
        int year = w.asOf().get(IsoFields.WEEK_BASED_YEAR);
        StringBuilder head = new StringBuilder();
        head.append(eyebrow(brand + " · 金属行情周报 · " + year + " 年第 " + week + " 周（" + md(w.weekStart()) + "–" + md(w.asOf()) + "）", NAVY_SUB))
                .append("<div style=\"").append(F).append("font-size:22px;line-height:1.3;font-weight:700;color:#ffffff;margin-top:4px;\">")
                .append(esc(w.title())).append("</div>")
                .append("<div style=\"").append(F).append("font-size:15px;line-height:1.65;color:#ffffff;margin-top:12px;\">")
                .append(esc(w.verdict())).append("</div><div style=\"margin-top:6px;\">");
        head.append(pill("铜 " + (w.jx().weekPct() == null ? "—" : arrowPct(w.jx().weekPct())), NAVY_SUB));
        head.append(pill("铝 " + arrowPct(w.alYen().weekPct()), NAVY_SUB));
        if (w.fx().now() != null) head.append(pill("美元/日元 " + fx(w.fx().now()), NAVY_SUB));
        head.append("</div>");
        b.append(headRow(head.toString(), NAVY));

        b.append(mixSection(w));
        b.append(marketSection(w));
        b.append(suggestionSection(w, appUrl));
        b.append(section("市场分析", null, list(w.analysis())));
        b.append(section("库存与出货", "仅按行情判断",
                "<div style=\"" + F + "font-size:14px;line-height:1.65;color:" + INK + ";\">" + esc(w.inventory()) + "</div>"
                        + note("系统里没有准确的实时库存，这一栏只看行情高低，不看手里有多少货。")));
        b.append(foot("数据来源：LME 价格与汇率来自 metals-api（周一至周六 07:30 取）；建値来自 JX 金属官网（工作日 9・12・15 点取）；收货结构来自本系统的收购伝票（不含作废与测试）。",
                "为什么收到这封邮件：您在 设定 → 通知设定 里登记了邮箱。周报每周一 07:30 发出；大变动时另发快报。"));
        close(b);
        return b.toString();
    }

    static String preheader(Weekly w) {
        StringBuilder sb = new StringBuilder();
        if (w.jx().now() != null) sb.append("铜建値 ").append(yen(w.jx().now())).append("・");
        if (w.cuUsd().now() != null) sb.append("LME 铜 $").append(perTon(w.cuUsd().now())).append("/吨・");
        long n = w.adjustCount();
        sb.append(n == 0 ? "收货价不用动" : n + " 个品目建议调价");
        return sb.toString();
    }

    private static String mixSection(Weekly w) {
        if (w.mix().isEmpty()) {
            return section("我们厂收的货，钱花在哪", "近 90 天", "<div style=\"" + F + "font-size:13px;color:" + MUTED + ";\">近 90 天没有收购伝票。</div>");
        }
        StringBuilder in = new StringBuilder();
        in.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>");
        for (GroupShare g : w.mix()) {
            if (g.pct().signum() <= 0) continue;
            in.append("<td width=\"").append(g.pct().setScale(1, RoundingMode.HALF_UP)).append("%\" height=\"14\" style=\"height:14px;background:")
                    .append(groupColor(g.group())).append(";font-size:1px;line-height:14px;mso-line-height-rule:exactly;border-right:2px solid #ffffff;\">&nbsp;</td>");
        }
        in.append("</tr></table>");
        in.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin-top:10px;\">");
        for (GroupShare g : w.mix()) {
            String label = g.group().label;
            if (g.group() == MetalMarketReport.Group.IRON && g.kg() != null && g.kg().signum() > 0) {
                label = "铁（" + g.kg().divide(BigDecimal.valueOf(1000), 0, RoundingMode.HALF_UP) + " 吨）";
            }
            in.append("<tr><td style=\"").append(F).append("font-size:13px;color:").append(INK).append(";padding:3px 0;\">")
                    .append("<span style=\"display:inline-block;width:9px;height:9px;background:").append(groupColor(g.group()))
                    .append(";margin-right:6px;\"></span>").append(esc(label)).append("</td><td align=\"right\" style=\"").append(F).append(N)
                    .append("font-size:13px;font-weight:700;color:").append(INK).append(";\">").append(g.pct().setScale(1, RoundingMode.HALF_UP)).append("%</td></tr>");
        }
        in.append("</table>");
        in.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin-top:12px;\">")
                .append(tier("重点盯", "铜：LME 美元价、汇率、JX 建値三个都看，每周细看"))
                .append(tier("常规看", "铁、铝：每周一行走势"))
                .append(tier("顺带看", "镍（不锈钢）、铅（电池）"))
                .append(tier("不关注", "锌、电子基板（收货极少）"))
                .append("</table>");
        return section("我们厂收的货，钱花在哪", "近 90 天 · 收货金额 " + wan(w.purchaseTotal90()), in.toString());
    }

    private static String tier(String k, String v) {
        return "<tr><td width=\"64\" valign=\"top\" style=\"" + F + "font-size:13px;color:" + MUTED + ";padding:3px 0;\">" + k + "</td>"
                + "<td style=\"" + F + "font-size:13px;color:" + INK + ";padding:3px 0;\">" + v + "</td></tr>";
    }

    private static String groupColor(MetalMarketReport.Group g) {
        return switch (g) {
            case COPPER -> COPPER;
            case MIXED -> WARN;
            case IRON -> MUTED;
            case ALU -> ALU;
            case OTHER -> LINE;
        };
    }

    private static String marketSection(Weekly w) {
        StringBuilder in = new StringBuilder();
        // 铜
        StringBuilder cu = new StringBuilder();
        cu.append(kv("LME 美元价", w.cuUsd().now() == null ? "—" : "$" + perTon(w.cuUsd().now()) + " /吨 " + colored(w.cuUsd().weekPct())));
        cu.append(kv("LME 折日元", w.cuYen().now() == null ? "—" : yen(w.cuYen().now()) + " /kg " + colored(w.cuYen().weekPct())));
        if (w.premiumPct() != null) cu.append(kv("建値比 LME 高", w.premiumPct().setScale(1, RoundingMode.HALF_UP) + "%（国内溢价）"));
        cu.append(kv("本周建値", esc(jxWeekText(w))));
        in.append(metal("铜", COPPER, yen(w.jx().now()), "/kg JX 建値", cu.toString(), "JX 建値（¥/kg）", w.jx(), COPPER, COPPER_TINT, false));
        // 铝
        StringBuilder al = new StringBuilder();
        al.append(kv("LME 美元价", w.alUsd().now() == null ? "—" : "$" + perTon(w.alUsd().now()) + " /吨 " + colored(w.alUsd().weekPct())));
        al.append(kv("本周", colored(w.alYen().weekPct())));
        if (w.alYen().weeksAgo8() != null) {
            al.append(kv("近 2 个月", colored(w.alYen().weeks8Pct()) + "（" + yen(w.alYen().weeksAgo8()) + " → " + yen(w.alYen().now()) + "）"));
        }
        in.append(metal("铝", ALU, yen(w.alYen().now()), "/kg LME 折日元", al.toString(), "LME 折日元（¥/kg）", w.alYen(), ALU, ALU_TINT, true));
        // 汇率
        StringBuilder f = new StringBuilder();
        BigDecimal d = w.fx().weekDiff();
        f.append(kv("本周", d == null ? "—" : coloredText(d, (d.signum() >= 0 ? "▲" : "▼") + d.abs().setScale(2, RoundingMode.HALF_UP) + " 日元")
                + (d == null || d.signum() == 0 ? "" : d.signum() > 0 ? "（日元走弱）" : "（日元走强）")));
        if (w.fxMin8() != null) f.append(kv("近 2 个月区间", fx(w.fxMin8()) + " ～ " + fx(w.fxMax8())));
        in.append(metal("美元 / 日元", FX, w.fx().now() == null ? "—" : fx(w.fx().now()), "", f.toString(), "美元兑日元", w.fx(), FX, FX_TINT, true));
        // 铁
        in.append("<tr><td colspan=\"2\" style=\"padding-top:14px;\">").append(name("铁", MUTED))
                .append("<div style=\"").append(F).append("font-size:13px;line-height:1.6;color:").append(WARN).append(";background:").append(WARN_SOFT)
                .append(";padding:8px 10px;margin-top:8px;\">现在没有铁的行情来源。接上公开的废钢行情（例如东京製鉄的 H2 收购价）之后，这里显示走势。</div></td></tr>");
        return section("核心行情", "近 9 周 · 每周日的值",
                "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\">" + in + "</table>"
                        + note("涨用红、跌用绿（中文习惯）。"));
    }

    static String jxWeekText(Weekly w) {
        if (w.jxChanges().isEmpty()) return "本周没有变动";
        StringBuilder sb = new StringBuilder();
        sb.append(yen(w.jx().weekAgo()));
        for (Point p : w.jxChanges()) sb.append(" → ").append(md(p.date())).append(" ").append(yen(p.value()));
        return sb.toString();
    }

    private static String metal(String title, String dot, String big, String unit, String kvRows, String cap,
                                Move m, String color, String tint, boolean topLine) {
        String border = topLine ? "border-top:1px solid " + LINE + ";" : "";
        // 左右 2 つの inline-block: 600 幅では横に並び、手机では縦に積む（2026-10-31 375 幅実測）
        return "<tr><td colspan=\"2\" valign=\"top\" style=\"padding:14px 0;font-size:0;" + border + "\">"
                + "<div style=\"display:inline-block;vertical-align:top;width:100%;max-width:368px;\">" + name(title, dot)
                + "<div style=\"" + F + N + "font-size:26px;line-height:1.2;font-weight:700;color:" + INK + ";margin-top:4px;\">" + big
                + "<span style=\"font-size:13px;font-weight:400;color:" + MUTED + ";\"> " + unit + "</span></div>"
                + "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin-top:8px;\">" + kvRows + "</table></div>"
                + "<div style=\"display:inline-block;vertical-align:top;width:100%;max-width:170px;\"><div style=\"padding:8px 0 0 12px;\">"
                + "<div style=\"" + F + "font-size:11px;color:" + MUTED + ";margin-bottom:2px;\">" + cap + "</div>"
                + spark(m.spark(), color, tint) + axis(m.spark()) + "</div></div></td></tr>";
    }

    private static String name(String title, String dot) {
        return "<div style=\"" + F + "font-size:15px;font-weight:700;color:" + INK + ";\"><span style=\"display:inline-block;width:10px;height:10px;border-radius:5px;background:"
                + dot + ";margin-right:8px;\"></span>" + title + "</div>";
    }

    private static String kv(String k, String v) {
        return "<tr><td style=\"" + F + "font-size:13px;color:" + MUTED + ";padding:1px 12px 1px 0;white-space:nowrap;\">" + k + "</td>"
                + "<td align=\"right\" style=\"" + F + N + "font-size:13px;color:" + INK + ";padding:1px 0;\">" + v + "</td></tr>";
    }

    /** 柱の高さ: 期間の最小〜最大を 12〜{@value #SPARK_H}px へ（全部同じ値なら真ん中）。最後の柱だけ濃い色。 */
    static String spark(List<Point> pts, String color, String tint) {
        if (pts.isEmpty()) {
            return "<div style=\"" + F + "font-size:12px;color:" + MUTED + ";height:" + SPARK_H + "px;\">暂无数据</div>";
        }
        BigDecimal min = pts.stream().map(Point::value).min(BigDecimal::compareTo).orElseThrow();
        BigDecimal max = pts.stream().map(Point::value).max(BigDecimal::compareTo).orElseThrow();
        StringBuilder sb = new StringBuilder("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>");
        for (int i = 0; i < pts.size(); i++) {
            int h = barHeight(pts.get(i).value(), min, max);
            String c = i == pts.size() - 1 ? color : tint;
            sb.append("<td valign=\"bottom\" height=\"").append(SPARK_H).append("\" style=\"height:").append(SPARK_H).append("px;padding:0 1px;\">")
                    .append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr><td height=\"").append(h)
                    .append("\" style=\"height:").append(h).append("px;background:").append(c)
                    .append(";font-size:1px;line-height:").append(h).append("px;mso-line-height-rule:exactly;\">&nbsp;</td></tr></table></td>");
        }
        return sb.append("</tr></table>").toString();
    }

    static int barHeight(BigDecimal v, BigDecimal min, BigDecimal max) {
        if (max.compareTo(min) == 0) return SPARK_H / 2;
        BigDecimal r = v.subtract(min).divide(max.subtract(min), 4, RoundingMode.HALF_UP);
        return 12 + r.multiply(BigDecimal.valueOf(SPARK_H - 12)).setScale(0, RoundingMode.HALF_UP).intValue();
    }

    private static String axis(List<Point> pts) {
        if (pts.isEmpty()) return "";
        return "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin-top:4px;\"><tr>"
                + "<td style=\"" + F + "font-size:11px;color:" + MUTED + ";\">" + md(pts.get(0).date()) + "</td>"
                + "<td align=\"right\" style=\"" + F + "font-size:11px;color:" + MUTED + ";\">" + md(pts.get(pts.size() - 1).date()) + "</td></tr></table>";
    }

    private static String suggestionSection(Weekly w, String appUrl) {
        StringBuilder t = new StringBuilder();
        t.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>")
                .append(th("品目 · 依据", true)).append(th("现收价", false)).append(th("建议", false)).append(th("每周收货", false)).append("</tr>");
        // 依据は品名の下の小字（手机 375 幅で 5 列目が 1 字ずつ折れたため・2026-10-31 実測）
        for (Suggestion s : w.suggestions()) {
            t.append("<tr>").append(td("<div style=\"font-size:13px;color:" + INK + ";\">" + esc(s.productName()) + "</div>"
                            + "<div style=\"font-size:11px;line-height:1.4;color:" + MUTED + ";margin-top:1px;\">" + esc(basis(s)) + "</div>", true, true))
                    .append(td(yen(s.current()), false, false))
                    .append(td(badge(s), false, false))
                    .append(td(s.weeklyKg() == null ? "—" : String.format("%,d kg", s.weeklyKg().longValue()), false, false))
                    .append("</tr>");
        }
        t.append("</table>");
        if (w.suggestions().isEmpty()) {
            t = new StringBuilder("<div style=\"" + F + "font-size:13px;color:" + MUTED + ";\">近 13 周没有可以比较的收货。</div>");
        }
        String btn = w.adjustCount() == 0 ? "" : button(appUrl);
        return section("收货价建议", "按近 8 周的「收货价 ÷ 行情」比例",
                t + note("规则：建议价和现收价相差 ¥" + MetalMarketReport.ADJUST_STEP_YEN
                        + " 以上才显示「上调」或「下调」，建议价按 ¥10 取整。每周收货是近 13 周的平均。建议只是参考，改价仍在商品管理里由人来改。")
                        + btn);
    }

    static String basis(Suggestion s) {
        return switch (s.action()) {
            case NO_SOURCE -> "没有行情来源，暂不给建议";
            case NO_HISTORY -> "近 8 周收货太少，暂不给建议";
            default -> (s.ref() == Ref.JX ? "建値 × " : "LME 折日元 × ")
                    + s.ratio().multiply(BigDecimal.valueOf(100)).setScale(1, RoundingMode.HALF_UP) + "%";
        };
    }

    static String actionText(Suggestion s) {
        return switch (s.action()) {
            case HOLD -> "维持";
            case UP -> "上调到 " + yen(s.suggested());
            case DOWN -> "下调到 " + yen(s.suggested());
            default -> "—";
        };
    }

    private static String badge(Suggestion s) {
        String bg, fg;
        switch (s.action()) {
            case UP -> { bg = UP_SOFT; fg = UP; }
            case DOWN -> { bg = DOWN_SOFT; fg = DOWN; }
            case HOLD -> { bg = SOFT; fg = MUTED; }
            default -> { return "—"; }
        }
        String text = s.action() == Action.HOLD ? "维持" : (s.action() == Action.UP ? "▲ " : "▼ ") + yen(s.suggested());
        return "<span style=\"display:inline-block;" + F + "font-size:12px;font-weight:700;padding:1px 8px;border-radius:4px;background:" + bg
                + ";color:" + fg + ";white-space:nowrap;\">" + text + "</span>";
    }

    // ───────────── 快报 ─────────────

    public static String flashPlain(FlashReport r) {
        StringBuilder sb = new StringBuilder();
        sb.append(r.subject()).append("\n\n").append(r.headline()).append("\n")
                .append(MetalMarketReport.num(r.flash().to(), r.flash().kind())).append(r.fromLabel()).append("\n\n");
        if (r.estimateNote() != null) sb.append(r.estimateNote()).append("\n\n");
        if (r.impact() != null) sb.append(r.impactLabel()).append(" 约 ").append(wan(r.impact())).append("\n");
        for (Suggestion s : r.suggestions()) {
            sb.append(s.productName()).append("　现 ").append(yen(s.current())).append("　").append(actionText(s)).append("\n");
        }
        for (String x : r.reasons()) sb.append("・").append(x).append("\n");
        return sb.toString();
    }

    public static String flashHtml(FlashReport r, LocalDateTime at, String appUrl, String brand) {
        MetalMarketReport.Direction dir = r.direction();
        String bg = r.flash().kind() == FlashKind.LME_ALU ? ALU : r.flash().kind() == FlashKind.FX ? FX : COPPER;
        StringBuilder b = new StringBuilder(12_000);
        open(b, r.headline());
        StringBuilder head = new StringBuilder();
        head.append(eyebrow(brand + " · 金属快报 · " + at.toLocalDate() + " " + two(at.getHour()) + ":" + two(at.getMinute()), "#f3e3d8"))
                .append("<div style=\"").append(F).append("font-size:22px;line-height:1.3;font-weight:700;color:#ffffff;margin-top:4px;\">")
                .append(esc(r.headline())).append("</div>")
                .append("<div style=\"margin-top:10px;\"><span style=\"").append(F).append(N).append("font-size:34px;font-weight:700;color:#ffffff;\">")
                .append(MetalMarketReport.num(r.flash().to(), r.flash().kind())).append("</span><span style=\"").append(F).append(N)
                .append("font-size:15px;color:#ffffff;\">").append(esc(r.fromLabel())).append("</span></div><div style=\"margin-top:6px;\">");
        for (String p : r.pills()) head.append(pill(p, "#f3e3d8"));
        head.append("</div>");
        b.append(headRow(head.toString(), bg));

        if (r.estimateNote() != null) {
            b.append(section("建値预估", null, "<div style=\"" + F + "font-size:13px;line-height:1.6;color:" + WARN + ";background:" + WARN_SOFT
                    + ";padding:8px 10px;\">" + esc(r.estimateNote()) + "</div>"));
        }
        if (r.impact() != null) {
            String cost = "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"8\" border=\"0\"><tr>"
                    + costCell(r.impactLabel(), "约 " + wan(r.impact()), WARN)
                    + costCell("受影响品目", r.suggestions().size() + " 个", INK) + "</tr></table>"
                    + note("按近 13 周平均每周收货量计算。");
            b.append(section(dir == MetalMarketReport.Direction.UP ? "调价的代价"
                    : dir == MetalMarketReport.Direction.MIXED ? "调价前后的差额" : "不调价会怎样", null, cost));
        }
        if (!r.suggestions().isEmpty()) {
            StringBuilder t = new StringBuilder("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>")
                    .append(th("品目", true)).append(th("现收价", false)).append(th("建议", false)).append(th("每周差额", false)).append("</tr>");
            for (Suggestion s : r.suggestions()) {
                t.append("<tr>").append(td(esc(s.productName()), true, false)).append(td(yen(s.current()), false, false))
                        .append(td(badge(s), false, false))
                        .append(td(s.weeklyImpact() == null ? "—" : yen(s.weeklyImpact().abs()), false, false)).append("</tr>");
            }
            t.append("</table>");
            b.append(section(dir == MetalMarketReport.Direction.DOWN ? "建议今天这样调" : "可以这样调", "按近 8 周的比例", t + button(appUrl)));
        } else {
            b.append(section("收货价", null, "<div style=\"" + F + "font-size:14px;color:" + INK + ";\">按近 8 周的比例算，收货价暂时不用动（差额都不到 ¥"
                    + MetalMarketReport.ADJUST_STEP_YEN + "）。</div>"));
        }
        if (!r.reasons().isEmpty()) b.append(section("原因", null, list(r.reasons())));
        b.append(foot("快报只在以下情况发：JX 建値一次变动 ¥" + MetalMarketReport.FLASH_JX_YEN.toPlainString() + " 以上；或 LME 铜、铝一周累计变动 "
                        + MetalMarketReport.FLASH_LME_PCT.toPlainString() + "% 以上；或美元兑日元一周变动 " + MetalMarketReport.FLASH_FX_YEN.toPlainString() + " 日元以上。",
                "其余的行情变化汇总在每周一 07:30 的周报里。"));
        close(b);
        return b.toString();
    }

    private static String costCell(String k, String v, String color) {
        return "<td width=\"50%\" style=\"background:" + SOFT + ";padding:12px;\"><div style=\"" + F + "font-size:12px;color:" + MUTED + ";\">" + esc(k) + "</div>"
                + "<div style=\"" + F + N + "font-size:20px;font-weight:700;color:" + color + ";margin-top:2px;\">" + v + "</div></td>";
    }

    // ───────────── 部品 ─────────────

    private static void open(StringBuilder b, String preheader) {
        b.append("<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\">")
                .append("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">")
                .append("<meta name=\"color-scheme\" content=\"light\"><meta name=\"supported-color-schemes\" content=\"light\"></head>")
                .append("<body style=\"margin:0;padding:0;background:").append(PAGE).append(";\">");
        b.append("<div style=\"display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;\">")
                .append(esc(preheader)).append("</div>");
        b.append("<!--[if mso]><table role=\"presentation\" width=\"600\" align=\"center\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr><td><![endif]-->");
        b.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"max-width:600px;margin:0 auto;background:")
                .append(PAPER).append(";\">");
    }

    private static void close(StringBuilder b) {
        b.append("</table><!--[if mso]></td></tr></table><![endif]--></body></html>");
    }

    private static String headRow(String inner, String bg) {
        return "<tr><td style=\"padding:22px 20px 20px;background:" + bg + ";\">" + inner + "</td></tr>";
    }

    private static String eyebrow(String s, String color) {
        return "<div style=\"" + F + "font-size:12px;letter-spacing:1px;color:" + color + ";\">" + esc(s) + "</div>";
    }

    private static String pill(String s, String border) {
        return "<span style=\"display:inline-block;" + F + N + "font-size:12px;color:#ffffff;border:1px solid " + border
                + ";border-radius:12px;padding:2px 9px;margin:8px 6px 0 0;\">" + esc(s) + "</span>";
    }

    private static String section(String title, String sub, String inner) {
        return "<tr><td style=\"padding:20px 20px;border-top:1px solid " + LINE + ";\">"
                + "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin-bottom:12px;\"><tr>"
                + "<td style=\"" + F + "font-size:15px;font-weight:700;color:" + INK + ";\">" + esc(title) + "</td>"
                + (sub == null ? "" : "<td align=\"right\" style=\"" + F + N + "font-size:12px;color:" + MUTED + ";\">" + esc(sub) + "</td>")
                + "</tr></table>" + inner + "</td></tr>";
    }

    private static String list(List<String> items) {
        StringBuilder sb = new StringBuilder("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\">");
        for (String s : items) {
            String text = esc(s);
            int colon = text.indexOf('：');
            if (colon > 0 && colon <= 6) text = "<b>" + text.substring(0, colon + 1) + "</b>" + text.substring(colon + 1);
            sb.append("<tr><td width=\"14\" valign=\"top\" style=\"").append(F).append("font-size:14px;line-height:1.65;color:").append(MUTED)
                    .append(";\">•</td><td style=\"").append(F).append(N).append("font-size:14px;line-height:1.65;color:").append(INK)
                    .append(";padding-bottom:8px;\">").append(text).append("</td></tr>");
        }
        return sb.append("</table>").toString();
    }

    private static String note(String s) {
        return "<div style=\"" + F + "font-size:12px;line-height:1.6;color:" + MUTED + ";margin-top:10px;\">" + esc(s) + "</div>";
    }

    private static String button(String appUrl) {
        String href = (appUrl == null || appUrl.isBlank() ? "https://app.recycle-navi.co.jp" : appUrl.replaceAll("/+$", "")) + "/products";
        return "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin-top:14px;\"><tr><td style=\"background:" + NAVY
                + ";border-radius:6px;\"><a href=\"" + esc(href) + "\" style=\"display:inline-block;" + F + "font-size:14px;font-weight:700;color:#ffffff;"
                + "text-decoration:none;padding:10px 18px;\">打开商品管理改价</a></td></tr></table>";
    }

    private static String foot(String... lines) {
        StringBuilder sb = new StringBuilder("<tr><td style=\"padding:16px 20px 20px;border-top:1px solid " + LINE + ";background:" + SOFT + ";\">");
        for (String l : lines) {
            sb.append("<div style=\"").append(F).append("font-size:12px;line-height:1.6;color:").append(MUTED).append(";margin-bottom:4px;\">")
                    .append(esc(l)).append("</div>");
        }
        return sb.append("</td></tr>").toString();
    }

    private static String th(String s, boolean left) {
        return "<th align=\"" + (left ? "left" : "right") + "\" style=\"" + F + "font-size:12px;font-weight:400;color:" + MUTED
                + ";padding:6px 6px;border-bottom:1px solid " + LINE + ";white-space:nowrap;\">" + s + "</th>";
    }

    private static String td(String s, boolean left, boolean why) {
        String extra = why ? "font-size:12px;color:" + MUTED + ";" : "font-size:13px;color:" + INK + ";white-space:nowrap;";
        return "<td align=\"" + (left ? "left" : "right") + "\" valign=\"top\" style=\"" + F + N + extra
                + "padding:8px 6px;border-bottom:1px solid " + LINE + ";\">" + s + "</td>";
    }

    /** 涨＝赤・跌＝緑・持平＝灰。 */
    private static String colored(BigDecimal pct) {
        if (pct == null) return "—";
        return coloredText(pct.setScale(1, RoundingMode.HALF_UP), arrowPct(pct));
    }

    private static String coloredText(BigDecimal sign, String text) {
        String c = sign.signum() > 0 ? UP : sign.signum() < 0 ? DOWN : MUTED;
        return "<span style=\"color:" + c + ";\">" + text + "</span>";
    }

    /** USD/kg → USD/吨（3 桁区切り）。 */
    static String perTon(BigDecimal usdKg) {
        return String.format("%,d", usdKg.multiply(BigDecimal.valueOf(1000)).setScale(0, RoundingMode.HALF_UP).longValueExact());
    }

    static String fx(BigDecimal v) { return v.setScale(2, RoundingMode.HALF_UP).toPlainString(); }

    /** 金額を「¥1.22 亿」「¥17.4 万」「¥8,600」で（中国語の読み方）。 */
    static String wan(BigDecimal v) {
        if (v == null) return "—";
        BigDecimal a = v.abs();
        if (a.compareTo(BigDecimal.valueOf(100_000_000)) >= 0) {
            return "¥" + v.divide(BigDecimal.valueOf(100_000_000), 2, RoundingMode.HALF_UP).toPlainString() + " 亿";
        }
        if (a.compareTo(BigDecimal.valueOf(10_000)) >= 0) {
            return "¥" + v.divide(BigDecimal.valueOf(10_000), 1, RoundingMode.HALF_UP).toPlainString() + " 万";
        }
        return yen(v);
    }

    private static String two(int n) { return n < 10 ? "0" + n : String.valueOf(n); }
}
