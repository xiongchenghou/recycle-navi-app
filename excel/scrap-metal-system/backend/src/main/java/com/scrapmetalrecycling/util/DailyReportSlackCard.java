package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.TextStyle;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * #経営日報 の営業日報（大王 2026-10-18 草稿 v2 https://claude.ai/artifact/BCX5amMKQT1wnVQwLtDV3Y 点頭）。
 * 「今日の生意はどうだったか」を 1 枚で: 買取・販売と先週同曜 → 入荷重量・今月累計 → 品目別 → 客 → お金・日結 →
 * 時間帯 → 相場と単価 → 気をつける所。
 *
 * <p>伝票カード（{@link SlipSlackCard}）と同じ作法: mrkdwn の {@code *} を使わず太字は rich_text、
 * 環境名（[Web-Prod]）は出さない（裁定 97）。DB には触らない純関数。取れなかった値は null で渡り、その行を出さない（0 と偽らない）。</p>
 */
public final class DailyReportSlackCard {

    private DailyReportSlackCard() {}

    public static final String ROUTE_REPORT = "経営日報";
    static final String CLOSED_COLOR = "#1a8f4c";
    static final String UNCLOSED_COLOR = "#b25e00";
    /** 品目別に並べる行数（それより下は「その他」へまとめる）。 */
    static final int CATEGORY_ROWS = 6;

    private static final ObjectMapper JSON = new ObjectMapper();

    /** 件数・金額。null = 取れなかった。 */
    public record Side(Integer count, BigDecimal amount) {}

    public record Category(String name, BigDecimal amount, BigDecimal weightKg) {}

    public record TopCustomer(String name, BigDecimal amount) {}

    /**
     * 相場と単価の 1 行（大王 2026-10-18 問答卡 ①）。分類の平均買値 ／ その分類の金属の自社建値 ・ LME の前日比。
     * metal・tatene・lmeChangePct は無ければ null（「—」と出す・数字を作らない）。
     */
    public record MarketLine(String category, BigDecimal avgUnitPrice, String metal, BigDecimal tatene,
                             BigDecimal lmeChangePct) {}

    /** 本人確認: その日の台帳で法の対象になった件数と、そのうち要対応の件数。 */
    public record IdCheck(int applicable, int actionNeeded) {}

    /** 日結。closed=false なら未締め（difference・closedBy は null）。 */
    public record Closing(boolean closed, BigDecimal difference, String closedBy) {}

    /**
     * 日報の中身。
     *
     * @param hourly 0〜23 時の件数（null = 取れなかった）
     * @param notifySent 印刷済み伝票のうち Slack カードが届いた枚数（notifyTotal が母数）
     * @param market 相場と単価（null = 取れなかった）
     * @param idCheck 本人確認の件数（null = 取れなかった）
     */
    public record Report(LocalDate date, boolean closed, LocalDateTime asOf,
                         Side purchase, Side sale, BigDecimal purchaseLastWeek, BigDecimal saleLastWeek,
                         BigDecimal purchaseWeightKg, BigDecimal nonFerrousWeightKg,
                         BigDecimal monthPurchase, BigDecimal lastMonthSamePeriod,
                         List<Category> categories,
                         Integer visitors, Integer newVisitors, Integer individual, Integer corporate,
                         Integer other, Integer unregistered, List<TopCustomer> top,
                         Side cashPaid, Side otherPaid, Closing closing, Side payLaterOpen,
                         int[] hourly,
                         Integer forcedPrint, Integer voided, Integer savedUnprinted,
                         Integer notifySent, Integer notifyTotal,
                         List<MarketLine> market, IdCheck idCheck) {}

    public record Card(String emailSubject, String plainText, String payloadJson) {}

    record Run(String text, boolean bold) {
        static Run b(String t) { return new Run(t, true); }
        static Run p(String t) { return new Run(t, false); }
    }

    public static Card build(Report r) {
        String title = dateLabel(r.date()) + " 営業日報";
        String status = statusLine(r);

        List<List<List<Run>>> sections = new ArrayList<>();
        List<String> sectionTitles = new ArrayList<>();
        add(sections, sectionTitles, null, kpiLines(r));
        add(sections, sectionTitles, "品目別（買取金額・重量）", categoryLines(r.categories()));
        add(sections, sectionTitles, "お客様", customerLines(r));
        add(sections, sectionTitles, "お金", moneyLines(r));
        add(sections, sectionTitles, "時間帯（件数）", hourLines(r.hourly()));
        add(sections, sectionTitles, "相場と単価（買取の平均単価／自社建値・LME 前日比）", marketLines(r.market()));
        add(sections, sectionTitles, "気をつける所", attentionLines(r));

        ArrayNode blocks = JSON.createArrayNode();
        blocks.add(context(status));
        StringBuilder plain = new StringBuilder(title).append("\n").append(status);
        for (int i = 0; i < sections.size(); i++) {
            blocks.add(divider());
            List<List<Run>> lines = new ArrayList<>();
            if (sectionTitles.get(i) != null) {
                lines.add(List.of(Run.b(sectionTitles.get(i))));
                plain.append("\n\n■ ").append(sectionTitles.get(i));
            } else {
                plain.append("\n");
            }
            lines.addAll(sections.get(i));
            for (List<Run> l : sections.get(i)) plain.append("\n").append(join(l));
            blocks.add(richText(lines));
        }

        String fallback = title + "　" + headline(r);
        ObjectNode payload = JSON.createObjectNode();
        payload.put("text", fallback);
        payload.putArray("blocks").add(header("📊 " + title));
        ObjectNode att = payload.putArray("attachments").addObject();
        att.put("color", r.closed() ? CLOSED_COLOR : UNCLOSED_COLOR);
        att.put("fallback", fallback);
        att.set("blocks", blocks);

        String subject = "【営業日報】" + dateLabel(r.date()) + " " + headline(r) + (r.closed() ? "" : "（未締め）");
        try {
            return new Card(subject, plain.toString(), JSON.writeValueAsString(payload));
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void add(List<List<List<Run>>> sections, List<String> titles, String title, List<List<Run>> lines) {
        if (lines.isEmpty()) return;
        sections.add(lines);
        titles.add(title);
    }

    /** 通知（ロック画面）と件名に出る 1 行: 「買取 63 件 ¥3,842,100 ・ 販売 2 件 ¥2,112,000」。 */
    static String headline(Report r) {
        List<String> p = new ArrayList<>();
        if (r.purchase() != null) p.add("買取 " + side(r.purchase()));
        if (r.sale() != null) p.add("販売 " + side(r.sale()));
        return String.join(" ・ ", p);
    }

    /** 見出しの下の灰字: 締め済なら差額と締めた人、未締めなら何時時点か。 */
    static String statusLine(Report r) {
        if (r.closed() && r.closing() != null && r.closing().closed()) {
            Closing c = r.closing();
            StringBuilder sb = new StringBuilder("✅ 日結 締め済");
            if (c.difference() != null) sb.append("・差額 ").append(signedYen(c.difference()));
            if (c.closedBy() != null && !c.closedBy().isBlank()) sb.append("・締め ").append(c.closedBy().strip());
            return sb.toString();
        }
        String at = r.asOf() == null ? "" : String.format("（%d:%02d 時点）", r.asOf().getHour(), r.asOf().getMinute());
        return "⚠️ 未締め" + at + "　日結がまだのため、ここまでの数字で送っています";
    }

    static List<List<Run>> kpiLines(Report r) {
        List<List<Run>> l = new ArrayList<>();
        if (r.purchase() != null) l.add(withCompare("買取 " + side(r.purchase()), r.purchase().amount(), r.purchaseLastWeek(), "先週同曜"));
        if (r.sale() != null) l.add(withCompare("販売 " + side(r.sale()), r.sale().amount(), r.saleLastWeek(), "先週同曜"));
        if (r.purchaseWeightKg() != null) {
            String nf = r.nonFerrousWeightKg() == null ? "" : "（うち非鉄 " + weight(r.nonFerrousWeightKg()) + "）";
            l.add(List.of(Run.p("入荷重量 "), Run.b(weight(r.purchaseWeightKg())), Run.p(nf)));
        }
        if (r.monthPurchase() != null) {
            l.add(withCompare("今月累計（買取） " + yen(r.monthPurchase()), r.monthPurchase(), r.lastMonthSamePeriod(), "先月同期"));
        }
        return l;
    }

    private static List<Run> withCompare(String bold, BigDecimal now, BigDecimal before, String label) {
        String cmp = SlipSlackCard.lastWeekComparison(now, before);
        if (cmp == null) return List.of(Run.b(bold));
        return List.of(Run.b(bold), Run.p("　" + label + " " + cmp));
    }

    /** 品目別: 「銅類　██████████　¥1,620,000・1.4 t」。棒は最大の金額を 10 として。 */
    static List<List<Run>> categoryLines(List<Category> cats) {
        List<List<Run>> l = new ArrayList<>();
        if (cats == null || cats.isEmpty()) return l;
        List<Category> rows = new ArrayList<>();
        BigDecimal restAmount = BigDecimal.ZERO, restWeight = BigDecimal.ZERO;
        for (int i = 0; i < cats.size(); i++) {
            if (i < CATEGORY_ROWS - 1 || cats.size() == CATEGORY_ROWS) {
                rows.add(cats.get(i));
            } else {
                restAmount = restAmount.add(nz(cats.get(i).amount()));
                restWeight = restWeight.add(nz(cats.get(i).weightKg()));
            }
        }
        if (cats.size() > CATEGORY_ROWS) rows.add(new Category("その他", restAmount, restWeight));
        BigDecimal max = BigDecimal.ZERO;
        for (Category c : rows) if (nz(c.amount()).compareTo(max) > 0) max = nz(c.amount());
        for (Category c : rows) {
            l.add(List.of(Run.b(c.name()), Run.p("　" + bar(nz(c.amount()), max) + "　" + yen(c.amount()) + "・" + weight(nz(c.weightKg())))));
        }
        return l;
    }

    static String bar(BigDecimal v, BigDecimal max) {
        if (max.signum() <= 0 || v.signum() <= 0) return "▏";
        int n = v.multiply(BigDecimal.TEN).divide(max, 0, RoundingMode.HALF_UP).intValue();
        return "█".repeat(Math.max(1, Math.min(10, n)));
    }

    static List<List<Run>> customerLines(Report r) {
        List<List<Run>> l = new ArrayList<>();
        if (r.visitors() != null) {
            String sub = r.newVisitors() == null ? ""
                    : "（新規 " + r.newVisitors() + "・常連 " + (r.visitors() - r.newVisitors()) + "）";
            l.add(List.of(Run.p("来店 "), Run.b(r.visitors() + " 人"), Run.p(sub)));
        }
        if (r.individual() != null) {
            List<String> k = new ArrayList<>();
            k.add("個人 " + r.individual());
            k.add("法人 " + nzi(r.corporate()));
            k.add("その他 " + nzi(r.other()));
            if (r.unregistered() != null && r.unregistered() > 0) k.add("顧客未登録 " + r.unregistered());
            l.add(List.of(Run.p("区分 " + String.join("・", k))));
        }
        if (r.purchase() != null && r.purchase().count() != null && r.purchase().count() > 0 && r.purchase().amount() != null) {
            BigDecimal avg = r.purchase().amount().divide(BigDecimal.valueOf(r.purchase().count()), 0, RoundingMode.HALF_UP);
            l.add(List.of(Run.p("買取 1 件あたり平均 "), Run.b(yen(avg))));
        }
        if (r.top() != null && !r.top().isEmpty()) {
            List<String> t = new ArrayList<>();
            for (TopCustomer c : r.top()) t.add(c.name() + " 様 " + yen(c.amount()));
            l.add(List.of(Run.p("本日の上位（買取） " + String.join(" ／ ", t))));
        }
        return l;
    }

    static List<List<Run>> moneyLines(Report r) {
        List<List<Run>> l = new ArrayList<>();
        if (r.cashPaid() != null) l.add(List.of(Run.p("現金で支払 "), Run.b(yen(r.cashPaid().amount())), Run.p("（" + nzi(r.cashPaid().count()) + " 件）")));
        if (r.otherPaid() != null) l.add(List.of(Run.p("振込・月締め・後日払い "), Run.b(yen(r.otherPaid().amount())), Run.p("（" + nzi(r.otherPaid().count()) + " 件）")));
        if (r.closing() != null) {
            if (r.closing().closed()) {
                String diff = r.closing().difference() == null ? "" : "　差額 " + signedYen(r.closing().difference());
                boolean ok = r.closing().difference() == null || r.closing().difference().signum() == 0;
                l.add(List.of(Run.p("日結 "), Run.b("締め済 " + (ok ? "✓" : "⚠️") + diff)));
            } else {
                l.add(List.of(Run.p("日結 "), Run.b("未締め")));
            }
        }
        if (r.payLaterOpen() != null && r.payLaterOpen().count() != null && r.payLaterOpen().count() > 0) {
            l.add(List.of(Run.p("未払の後日払い " + r.payLaterOpen().count() + " 件 " + yen(r.payLaterOpen().amount()))));
        }
        return l;
    }

    /** 最初に件数のあった時〜最後の時を 1 行の棒で: 「8 時 ▂▅█▇▃ 17 時」。 */
    static List<List<Run>> hourLines(int[] hourly) {
        List<List<Run>> l = new ArrayList<>();
        if (hourly == null) return l;
        int first = -1, last = -1, max = 0;
        for (int h = 0; h < hourly.length; h++) {
            if (hourly[h] > 0) {
                if (first < 0) first = h;
                last = h;
                max = Math.max(max, hourly[h]);
            }
        }
        if (first < 0) return l;
        String steps = "▁▂▃▄▅▆▇█";
        StringBuilder sb = new StringBuilder();
        int peak = first;
        for (int h = first; h <= last; h++) {
            int v = hourly[h];
            sb.append(v == 0 ? ' ' : steps.charAt(Math.min(7, (v * 8 - 1) / max)));
            if (v > hourly[peak]) peak = h;
        }
        l.add(List.of(Run.p(first + " 時 " + sb + " " + last + " 時　"), Run.p("いちばん多い " + peak + " 時台 " + hourly[peak] + " 件")));
        return l;
    }

    /**
     * 「線類 平均 ¥1,017／建値 ¥2,380（43%）・LME 銅 前日比 −1.3%」。建値・LME が無ければ「—」。
     * 建値は金属そのもの（JX の銅建値など）なので、品目の平均とは「建値の何 %」で並べる（差の % は −50% のように警報に見える）。
     */
    static List<List<Run>> marketLines(List<MarketLine> market) {
        List<List<Run>> l = new ArrayList<>();
        if (market == null) return l;
        int n = 0;
        for (MarketLine m : market) {
            if (m.avgUnitPrice() == null) continue;
            if (n++ >= CATEGORY_ROWS) break;
            String tatene = m.tatene() == null || m.tatene().signum() <= 0 ? "建値 —"
                    : "建値 " + yen(m.tatene()) + "（" + m.avgUnitPrice().multiply(BigDecimal.valueOf(100))
                            .divide(m.tatene(), 0, RoundingMode.HALF_UP) + "%）";
            String lme = m.metal() == null || m.lmeChangePct() == null ? "LME —"
                    : "LME " + metalLabel(m.metal()) + " 前日比 " + signedPct(m.lmeChangePct());
            l.add(List.of(Run.p(m.category() + " 平均 "), Run.b(yen(m.avgUnitPrice())), Run.p("／" + tatene + "・" + lme)));
        }
        return l;
    }

    static String metalLabel(String metal) {
        return switch (metal) {
            case "COPPER" -> "銅";
            case "ALUMINUM" -> "アルミ";
            case "NICKEL" -> "ニッケル";
            case "ZINC" -> "亜鉛";
            default -> metal;
        };
    }

    /** 小数 1 桁・「+1.2%」「−0.6%」「±0.0%」 */
    static String signedPct(BigDecimal pct) {
        BigDecimal v = pct.setScale(1, RoundingMode.HALF_UP);
        String abs = v.abs().toPlainString();
        return (v.signum() > 0 ? "+" : v.signum() < 0 ? "−" : "±") + abs + "%";
    }

    /** 本人確認: 全部済なら「本人確認 全 N 件済」、残りがあれば「⚠️ 本人確認 要対応 M 件／対象 N 件」。 */
    static String idCheckFlag(IdCheck c) {
        if (c == null) return null;
        if (c.applicable() == 0) return "本人確認 対象なし";
        if (c.actionNeeded() == 0) return "本人確認 全 " + c.applicable() + " 件済";
        return "⚠️ 本人確認 要対応 " + c.actionNeeded() + " 件／対象 " + c.applicable() + " 件";
    }

    static List<List<Run>> attentionLines(Report r) {
        List<String> p = new ArrayList<>();
        String id = idCheckFlag(r.idCheck());
        if (id != null) p.add(id);
        if (r.forcedPrint() != null) p.add("強制印刷 " + r.forcedPrint() + " 件");
        if (r.voided() != null) p.add("作廃 " + r.voided() + " 件");
        if (r.savedUnprinted() != null) p.add("保存したまま未印刷 " + r.savedUnprinted() + " 件");
        List<List<Run>> l = new ArrayList<>();
        if (!p.isEmpty()) l.add(List.of(Run.p(String.join("・", p))));
        if (r.notifySent() != null && r.notifyTotal() != null) {
            boolean all = r.notifySent().intValue() == r.notifyTotal().intValue();
            l.add(List.of(Run.p("伝票通知 "), Run.b(r.notifySent() + "/" + r.notifyTotal() + " 送信済" + (all ? "" : " ⚠️ 届いていない伝票あり"))));
        }
        return l;
    }

    // ── 小道具 ──

    /** 「10/17（金）」 */
    static String dateLabel(LocalDate d) {
        return d.getMonthValue() + "/" + d.getDayOfMonth() + "（" + d.getDayOfWeek().getDisplayName(TextStyle.SHORT, Locale.JAPAN) + "）";
    }

    private static String side(Side s) {
        return nzi(s.count()) + " 件 " + yen(s.amount());
    }

    private static int nzi(Integer v) { return v == null ? 0 : v; }

    private static BigDecimal nz(BigDecimal v) { return v == null ? BigDecimal.ZERO : v; }

    static String yen(BigDecimal v) { return SlipSlackCard.yen(v); }

    private static String signedYen(BigDecimal v) {
        return v.signum() > 0 ? "+" + yen(v) : yen(v);
    }

    static String weight(BigDecimal kg) {
        if (kg.compareTo(BigDecimal.valueOf(1000)) >= 0) {
            return new DecimalFormat("#,##0.0", DecimalFormatSymbols.getInstance(Locale.JAPAN))
                    .format(kg.divide(BigDecimal.valueOf(1000), 1, RoundingMode.HALF_UP)) + " t";
        }
        return new DecimalFormat("#,##0.#", DecimalFormatSymbols.getInstance(Locale.JAPAN)).format(kg) + " kg";
    }

    private static String join(List<Run> runs) {
        StringBuilder sb = new StringBuilder();
        for (Run r : runs) sb.append(r.text());
        return sb.toString();
    }

    private static ObjectNode plain(String text) {
        return JSON.createObjectNode().put("type", "plain_text").put("text", text).put("emoji", true);
    }

    private static ObjectNode header(String text) {
        ObjectNode h = JSON.createObjectNode().put("type", "header");
        h.set("text", plain(text));
        return h;
    }

    private static ObjectNode divider() {
        return JSON.createObjectNode().put("type", "divider");
    }

    private static ObjectNode context(String text) {
        ObjectNode c = JSON.createObjectNode().put("type", "context");
        c.putArray("elements").add(plain(text));
        return c;
    }

    private static ObjectNode richText(List<List<Run>> lines) {
        ObjectNode rt = JSON.createObjectNode().put("type", "rich_text");
        ObjectNode sec = rt.putArray("elements").addObject().put("type", "rich_text_section");
        ArrayNode els = sec.putArray("elements");
        for (int i = 0; i < lines.size(); i++) {
            List<Run> runs = new ArrayList<>(lines.get(i));
            if (i < lines.size() - 1) runs.add(Run.p("\n"));
            for (Run r : runs) {
                if (r.text().isEmpty()) continue;
                ObjectNode t = els.addObject().put("type", "text").put("text", r.text());
                if (r.bold()) t.putObject("style").put("bold", true);
            }
        }
        return rt;
    }
}
