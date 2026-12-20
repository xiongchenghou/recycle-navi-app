package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Slack の伝票カード（Block Kit）を組み立てる純関数（大王 2026-10-18 草稿 v3
 * https://claude.ai/artifact/JNqL9tisyFNJgP6qGSb4Hh 点頭）。
 *
 * <p>大王:「slack的通知是我随时随地能最快掌握全局的唯一最快最好的途径」。だから 1 枚で
 * 「買いか売りか・金額 → 誰・何回目か → 付け方・車・担当 → 明細 → 税と支払 →
 * 今日の進み具合・この客の今年」が読めるようにする（10-20 v5 B: 一番上に取引日と番号・今月累計と新規客の数は日報へ）。</p>
 *
 * <p><b>mrkdwn（{@code *…*}）を一切使わない。</b>Slack の {@code *太字*} は「・」や漢字に
 * 接すると効かず、星号がそのまま客の画面に出た（10-18 本番・大王「绝不出现…好难看」）。
 * 太字は rich_text の {@code style.bold}、小さい灰字は context の plain_text で表す。
 * 環境名（[Web-Prod] 等）はどの環境でも出さない（大王 10-18「绝对不要再标」）。</p>
 *
 * <p>DB には触らない。累計は呼び側（{@code NotificationService}）が「この伝票の時点で」数えて
 * {@link Context} で渡す。取れなかった値は null のまま渡し、その欄だけ出さない（0 と偽らない）。</p>
 */
public final class SlipSlackCard {

    private SlipSlackCard() {}

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final DateTimeFormatter MD = DateTimeFormatter.ofPattern("M/d");
    private static final DateTimeFormatter HMS = DateTimeFormatter.ofPattern(" HH:mm:ss");
    private static final DateTimeFormatter HM = DateTimeFormatter.ofPattern("HH:mm");
    /** 高額の目安（草稿の「💰 高額 30 万円以上」） */
    static final BigDecimal HIGH_AMOUNT = new BigDecimal("300000");
    static final String PURCHASE_COLOR = "#0071e3";
    static final String SALE_COLOR = "#ff9500";

    /**
     * この伝票の時点での累計。どれも null = 取れなかった（その欄を出さない）。
     *
     * @param dayCount      その日・その区分の、この伝票までの件数（この伝票を含む）
     * @param dayAmount     同・金額合計
     * @param dayWeightKg   同・正味重量合計
     * @param lastWeekAmount 先週の同じ曜日・同じ時刻までの金額（比較用）
     * @param visits        この客・この区分の通算来店回数（束は 1 回）
     * @param yearVisits    同・今年の来店回数
     * @param yearAmount    同・今年の金額
     * @param prevVisitAt   前回の来店日時
     * @param newCustomersToday 今日初めて来た客の数（この伝票の時点まで）
     * @param newCustomersMonth 今月初めて来た客の数（同）
     * @param customerKind  顧客区分（INDIVIDUAL / CORPORATE / SOLE_PROPRIETOR）
     * @param forcedPrint   署名なしの強制印刷か
     * @param allVisits     この客の通算来店回数（買取・販売を問わない。新規客の判定はこれで行う）
     * @param monthAmount   今月・その区分の、この伝票までの金額合計（この伝票を含む・作廃を除く）
     */
    public record Context(Integer dayCount, BigDecimal dayAmount, BigDecimal dayWeightKg,
                          BigDecimal lastWeekAmount, Integer visits, Integer yearVisits,
                          BigDecimal yearAmount, LocalDateTime prevVisitAt,
                          Integer newCustomersToday, Integer newCustomersMonth,
                          String customerKind, boolean forcedPrint, Integer allVisits,
                          BigDecimal monthAmount) {
        public static Context empty() {
            return new Context(null, null, null, null, null, null, null, null, null, null, null, false, null, null);
        }

        /** 初めての客か（区分を問わない通算で判定。取れなければ区分別で代用）。null = 判定不能。 */
        Boolean firstVisit() {
            if (allVisits != null) return allVisits <= 1;
            return visits == null ? null : visits <= 1;
        }
    }

    /** route は Slack の宛先（買取伝票 / 販売伝票）。payloadJson は Webhook へそのまま POST する本文。 */
    public record Card(String route, String fallbackText, String payloadJson) {}

    public static final String ROUTE_PURCHASE = "買取伝票";
    public static final String ROUTE_SALE = "販売伝票";

    public static boolean isSale(SlipDTO slip) {
        return "SALE".equals(slip.getSlipType());
    }

    /** rich_text の 1 片（太字か否か）。 */
    record Run(String text, boolean bold, boolean strike) {
        Run(String text, boolean bold) { this(text, bold, false); }
        static Run b(String t) { return new Run(t, true); }
        static Run p(String t) { return new Run(t, false); }
        /** 取り消し線（訂正カードの旧い値）。 */
        static Run s(String t) { return new Run(t, false, true); }
    }

    public static Card build(SlipDTO slip, Context ctx) {
        return build(slip, ctx, JstBusinessDate.today());
    }

    /** {@code today} は「送る日」（JST）。取引日と比べて通知の 2 行目を決める。試験から日を固定するため分けてある。 */
    static Card build(SlipDTO slip, Context ctx, java.time.LocalDate today) {
        if (ctx == null) ctx = Context.empty();
        boolean sale = isSale(slip);
        String kindLabel = sale ? "販売" : "買取";
        BigDecimal total = nz(slip.getTotalAmount());

        List<String> badges = badges(slip, ctx, total);
        String sub = customerSub(slip, ctx);
        List<String> chips = chips(slip);
        List<List<Run>> items = itemLines(slip, sale);
        List<List<Run>> pay = payLines(slip, sale, total);
        List<String> stats = statLines(ctx, sale);

        ArrayNode blocks = JSON.createArrayNode();
        // 本日第 N 件・本日累計はカードの一番上に大見出しで（大王 10-18 草稿 v4 A
        // https://claude.ai/artifact/CoEYwoNYA2QdMYwtrbLkYR 「很重要，要明显」）。Slack で大きい字は header だけ。
        // 今月累計は 10-20 v5 B で外した（大王「本月总销售额，还是放到营业日报里去吧」・日報の「今月累計」が受け持つ）。
        for (String h : progressHeaders(ctx)) blocks.add(header(h));
        String progressSub = progressSub(ctx, sale);
        if (progressSub != null) blocks.add(context(progressSub));
        if (blocks.size() > 0) blocks.add(divider());

        List<List<Run>> who = new ArrayList<>();
        who.add(List.of(Run.b(nameOf(slip)), Run.p(" 様")));
        if (!badges.isEmpty() || sub != null) {
            List<Run> line = new ArrayList<>();
            if (!badges.isEmpty()) line.add(Run.b(String.join("　", badges)));
            if (sub != null) line.add(Run.p((badges.isEmpty() ? "" : "　") + sub));
            who.add(line);
        }
        blocks.add(richText(who));
        blocks.add(context(String.join("　　", chips)));

        if (!items.isEmpty()) {
            blocks.add(divider());
            blocks.add(richText(items));
        }
        if (!pay.isEmpty()) {
            blocks.add(divider());
            blocks.add(richText(pay));
        }
        String remarks = slip.getRemarks();
        if (remarks != null && !remarks.isBlank()) blocks.add(context("📝 " + remarks.strip()));
        if (!stats.isEmpty()) {
            blocks.add(divider());
            for (String st : stats) blocks.add(context(st));
        }

        // 手機のロック画面は text の先頭 2 行しか見えない（通知が重なると 2 行・裁定 365 大王 12-20 問答卡「A 第几件在最前」
        // 草稿 https://claude.ai/artifact/DFyCoEftKv1sCf9ReoU4rU）。1 行目「第N件 買取 ¥ 名 様」・2 行目「本日累計・No.・時:分」。
        // 取引日（v5 B）はカードの一番上に残る。送る日と違う伝票だけ 2 行目を「⚠ M/d（曜）の伝票・No.」にする。
        List<String> second = new ArrayList<>();
        if (ctx.dayAmount() != null) second.add("本日累計 " + yen(ctx.dayAmount()));
        if (slip.getSlipNo() != null) second.add("No." + slip.getSlipNo());
        if (slip.getTransactionDate() != null) second.add(HM.format(slip.getTransactionDate()));
        String first = (ctx.dayCount() != null ? "第" + ctx.dayCount() + "件 " : "")
                + kindLabel + " " + yen(total) + " " + nameOf(slip) + " 様";
        String fallback = lockScreenText(first, slip, today, second);
        // 手機の通知（ロック画面）は message.text しか読まない。text だけ置くとカードの上に同じ行が
        // 重複して出る（v2 の不具合）ので、大見出しを top-level blocks に置く —— blocks が在ると
        // text は画面に出ず通知だけに使われる。残りは色帯の attachment の中。
        ObjectNode payload = JSON.createObjectNode();
        payload.put("text", fallback);
        // 一番上は伝票の取引日と番号（大王 10-20「将来查的时候，根本不知道是哪一天的订单」草稿 v5 B
        // https://claude.ai/artifact/MX4oLvioCcVUjkkFUeaMbX）。Slack の送信時刻ではなく transaction_date。
        ArrayNode top = payload.putArray("blocks");
        top.add(richText(List.of(dateLine(slip))));
        top.add(header(kindLabel + " " + yen(total)));
        ObjectNode att = payload.putArray("attachments").addObject();
        att.put("color", sale ? SALE_COLOR : PURCHASE_COLOR);
        att.put("fallback", fallback);
        att.set("blocks", blocks);

        StringBuilder plain = new StringBuilder(fallback);
        for (String h : progressHeaders(ctx)) plain.append("\n").append(h);
        if (progressSub != null) plain.append("\n").append(progressSub);
        if (!chips.isEmpty()) plain.append("\n").append(String.join(" ", chips));
        for (List<Run> l : items) plain.append("\n").append(join(l));
        for (List<Run> l : pay) plain.append("\n").append(join(l));
        for (String st : stats) plain.append("\n").append(st);
        try {
            return new Card(sale ? ROUTE_SALE : ROUTE_PURCHASE, plain.toString(), JSON.writeValueAsString(payload));
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    // ── 各行 ──

    /** 名前の下の札。NEW は 1 か所だけ（v2 は名前の横と「新規客」で 2 回出ていた）。 */
    static List<String> badges(SlipDTO slip, Context ctx, BigDecimal total) {
        List<String> b = new ArrayList<>();
        if (Boolean.TRUE.equals(slip.getIsTest())) b.add("🧪 テスト");
        if (ctx.forcedPrint()) b.add("⚠️ 強制印刷（署名なし）");
        if (slip.getCustomerId() != null && Boolean.TRUE.equals(ctx.firstVisit())) b.add("🆕 初めてのお客様");
        if (total.compareTo(HIGH_AMOUNT) >= 0) b.add("💰 高額 30 万円以上");
        return b;
    }

    /** 札の横の灰字: 「個人・常連 37 回目（前回 10/11）」。 */
    static String customerSub(SlipDTO slip, Context ctx) {
        List<String> sub = new ArrayList<>();
        String kind = kindLabel(ctx.customerKind());
        if (kind != null) sub.add(kind);
        if (slip.getCustomerId() == null) {
            sub.add("顧客未登録");
        } else if (!Boolean.TRUE.equals(ctx.firstVisit()) && ctx.visits() != null) {
            String k = isSale(slip) ? "販売" : "買取";
            if (ctx.visits() <= 1) sub.add(k + "は初めて");
            else sub.add((isSale(slip) ? "販売 " : "常連 ") + ctx.visits() + " 回目"
                    + (ctx.prevVisitAt() != null ? "（前回 " + MD.format(ctx.prevVisitAt()) + "）" : ""));
        }
        return sub.isEmpty() ? null : String.join("・", sub);
    }

    /**
     * 一番上の 1 行:「2026年10月20日（火） 10:15:00　No.100245」（日付と時刻だけ太字）。取引日が無ければ番号だけ（日付を偽らない）。
     * 時刻は取引日時（Web の伝票は最初に保存した時刻・送信時刻ではない）の時分秒（大王 2026-10-27「每条消息都不知道是几点几分」）。
     * 訂正カードも同じ行を使う。番号が無ければ「No.null」を刷らず日付だけ、両方無ければ「No.—」
     * （空の rich_text は Slack が 400 で弾くので必ず 1 字は出す・A 査読 #1004）。
     */
    static List<Run> dateLine(SlipDTO slip) {
        String no = slip.getSlipNo() == null ? null : "No." + slip.getSlipNo();
        LocalDateTime d = slip.getTransactionDate();
        if (d == null) return List.of(Run.p(no == null ? "No.—" : no));
        String date = d.getYear() + "年" + d.getMonthValue() + "月" + d.getDayOfMonth() + "日（"
                + WEEKDAYS[d.getDayOfWeek().getValue() - 1] + "）" + HMS.format(d);
        return no == null ? List.of(Run.b(date)) : List.of(Run.b(date), Run.p("　" + no));
    }

    /**
     * 通知（ロック画面）の本文 2 行（裁定 365）。{@code second} は当日の 2 行目の項目（欠けた項目は入れない）。
     * 取引日が {@code today} と違えば 2 行目を「⚠ M/d（曜）の伝票・No.…」に替え、{@code tail} を後ろに足す。
     * 2 行目に何も無ければ 1 行だけ（空の行や「・」だけを残さない）。
     */
    static String lockScreenText(String first, SlipDTO slip, java.time.LocalDate today, List<String> second, String... tail) {
        LocalDateTime d = slip.getTransactionDate();
        List<String> line = new ArrayList<>();
        if (d != null && today != null && !d.toLocalDate().equals(today)) {
            line.add("⚠ " + MD.format(d) + "（" + WEEKDAYS[d.getDayOfWeek().getValue() - 1] + "）の伝票");
            if (slip.getSlipNo() != null) line.add("No." + slip.getSlipNo());
        } else {
            line.addAll(second);
        }
        for (String t : tail) if (t != null && !t.isBlank()) line.add(t);
        return line.isEmpty() ? first : first + "\n" + String.join("・", line);
    }

    /** 曜日は自前の表で（Locale の短縮名は JDK の版で揺れる）。DayOfWeek は月曜＝1。 */
    private static final String[] WEEKDAYS = {"月", "火", "水", "木", "金", "土", "日"};

    /** 小さい灰字の札: 付け方・車牌・担当（番号は一番上の日付の行へ移した・10-20 v5 B）。 */
    static List<String> chips(SlipDTO slip) {
        List<String> t = new ArrayList<>();
        String pay = paymentLabel(slip);
        if (pay != null) t.add(pay);
        String plate = plateLabel(slip);
        if (plate != null) t.add("🚚 " + plate);
        if (slip.getOperatorName() != null && !slip.getOperatorName().isBlank()) {
            t.add("👤 " + slip.getOperatorName().strip());
        }
        return t;
    }

    /**
     * 明細: 品目ごとに「品名」1 行＋「82.0 kg × ¥1,490 ＝ ¥122,180」1 行、最後に合計。
     * 等幅の枠は手機で幅が足りず 1 行が 2 つに折れたのでやめた。調整行は金額だけ。
     */
    static List<List<Run>> itemLines(SlipDTO slip, boolean sale) {
        List<List<Run>> lines = new ArrayList<>();
        if (slip.getItems() == null || slip.getItems().isEmpty()) return lines;
        for (SlipItemDTO it : slip.getItems()) {
            String name = it.getProductName() == null || it.getProductName().isBlank() ? "（品名なし）" : it.getProductName().strip();
            lines.add(List.of(Run.b(name)));
            if (isAdjustmentRow(it)) {
                lines.add(List.of(Run.b(yen(it.getAmount()))));
            } else {
                String unit = UnitRule.effective(it.getUnit(), it.getProductName());
                lines.add(List.of(Run.p(qty(it.getNetWeight()) + " " + unit + " × ¥" + price(it.getUnitPrice()) + " ＝ "),
                        Run.b(yen(it.getAmount()))));
            }
        }
        String totalQty = com.scrapmetalrecycling.service.NotificationService.quantitySummary(slip);
        String head = (sale ? "小計" : "合計") + (totalQty == null || totalQty.isBlank() ? "" : " " + totalQty) + " ・ ";
        lines.add(List.of(Run.p(head), Run.b(yen(sale ? subtotal(slip) : nz(slip.getTotalAmount())))));
        return lines;
    }

    /** 税・印紙・支払。最後の 1 行（お支払額／請求額）だけ太字。 */
    static List<List<Run>> payLines(SlipDTO slip, boolean sale, BigDecimal total) {
        List<List<Run>> l = new ArrayList<>();
        BigDecimal tax = slip.getTaxAmount();
        if (sale) {
            String rate = slip.getTaxRate() != null ? " " + slip.getTaxRate().stripTrailingZeros().toPlainString() + "%" : "";
            if (tax != null) l.add(List.of(Run.p("消費税（外税" + rate + "） " + yen(tax))));
        } else if (tax != null) {
            l.add(List.of(Run.p("うち消費税（内税） " + yen(tax))));
        }
        if (slip.getDeductionAmount() != null && slip.getDeductionAmount() > 0) {
            l.add(List.of(Run.p("情報未提供の差引 −" + yen(BigDecimal.valueOf(slip.getDeductionAmount())))));
        }
        if (sale) {
            l.add(List.of(Run.b("請求額（税込） " + yen(total))));
        } else {
            boolean bundled = slip.getContinuationOfSlipId() != null || slip.getSplitGroupKey() != null;
            boolean cash = "CASH".equals(slip.getPaymentMethod());
            if (cash && !bundled && StampDutyRule.required(total)) {
                l.add(List.of(Run.p("印紙代 −" + yen(StampDutyRule.DEDUCTION))));
                l.add(List.of(Run.b("お支払額 " + yen(total.subtract(StampDutyRule.DEDUCTION)))));
            } else if (cash && bundled) {
                l.add(List.of(Run.b("お支払額 束の合計で判定")));
            }
        }
        return l;
    }

    /**
     * 金額の下の大見出し:「📈 本日 第 43 件 ・ ¥1,794,795」。
     * 金額は同じ区分（買取カードは買取だけ・販売カードは販売だけ）で、この伝票を含む。取れなければその行を出さない。
     * 「🗓 今月」は 10-20 v5 B で外した（日報へ）。
     */
    static List<String> progressHeaders(Context ctx) {
        List<String> out = new ArrayList<>();
        if (ctx.dayCount() != null || ctx.dayAmount() != null) {
            StringBuilder sb = new StringBuilder("📈 本日");
            if (ctx.dayCount() != null) sb.append(" 第 ").append(ctx.dayCount()).append(" 件");
            if (ctx.dayAmount() != null) sb.append(ctx.dayCount() != null ? " ・ " : " ").append(yen(ctx.dayAmount()));
            out.add(sb.toString());
        }
        return out;
    }

    /** 大見出しの下の灰字: 先週同曜の比と（買取だけ）本日の重量。 */
    static String progressSub(Context ctx, boolean sale) {
        List<String> p = new ArrayList<>();
        String cmp = lastWeekComparison(ctx.dayAmount(), ctx.lastWeekAmount());
        if (cmp != null) p.add("先週同曜 " + cmp);
        if (!sale && ctx.dayWeightKg() != null && ctx.dayWeightKg().signum() > 0) p.add(weight(ctx.dayWeightKg()));
        return p.isEmpty() ? null : String.join("　・　", p);
    }

    /**
     * 底の 1 行: この客の今年だけ。竖线「｜」も太字も使わない（本日の進み具合は一番上へ移した）。
     * 「新規客 本日・今月」は 10-20 v5 B ④で外した。
     */
    static List<String> statLines(Context ctx, boolean sale) {
        List<String> out = new ArrayList<>();
        if (ctx.yearAmount() != null && ctx.yearVisits() != null) {
            out.add("👥 この客 今年 " + ctx.yearVisits() + " 回・" + yen(ctx.yearAmount()));
        }
        return out;
    }

    /** 先週同曜の比。先週が 0 なら比を出せないので「先週 0」と書く。 */
    static String lastWeekComparison(BigDecimal today, BigDecimal lastWeek) {
        if (today == null || lastWeek == null) return null;
        if (lastWeek.signum() == 0) return "先週 ¥0";
        long pct = today.subtract(lastWeek).multiply(BigDecimal.valueOf(100))
                .divide(lastWeek, 0, RoundingMode.HALF_UP).longValue();
        return (pct > 0 ? "+" : pct < 0 ? "−" : "±") + Math.abs(pct) + "%";
    }

    private static BigDecimal subtotal(SlipDTO slip) {
        BigDecimal t = nz(slip.getTotalAmount());
        return slip.getTaxAmount() == null ? t : t.subtract(slip.getTaxAmount());
    }

    // ── 小道具 ──

    static String kindLabel(String kind) {
        if (kind == null) return null;
        return switch (kind) {
            case "INDIVIDUAL" -> "個人";
            case "CORPORATE" -> "法人";
            case "SOLE_PROPRIETOR" -> "個人事業主";
            default -> null;
        };
    }

    static String paymentLabel(SlipDTO slip) {
        String m = slip.getPaymentMethod();
        if (m == null) return null;
        return switch (m) {
            case "CASH" -> "💴 現金";
            case "TRANSFER" -> "🏦 振込";
            case "MONTHLY" -> "🗓 月締め";
            case PayLaterRule.METHOD -> "⏳ 後日払い" + (slip.getPayLaterDueDate() != null
                    ? "（" + MD.format(slip.getPayLaterDueDate()) + "）" : "");
            default -> m;
        };
    }

    static String plateLabel(SlipDTO slip) {
        List<String> p = new ArrayList<>();
        for (String s : new String[]{slip.getPlateNo(), slip.getPlateRegion(), slip.getPlateClass(), slip.getPlateKana()}) {
            if (s != null && !s.isBlank()) p.add(s.strip());
        }
        return p.isEmpty() ? null : String.join(" ", p);
    }

    static String nameOf(SlipDTO slip) {
        String n = slip.getCustomerName();
        return n == null || n.isBlank() ? "（名前なし）" : n.strip();
    }

    static boolean isAdjustmentRow(SlipItemDTO it) {
        BigDecimal amt = it.getAmount();
        if (amt == null || amt.signum() == 0) return false;
        return zero(it.getGrossWeight()) && zero(it.getEmptyWeight()) && zero(it.getDustDeduction())
                && zero(it.getWeightDeduction()) && zero(it.getNetWeight()) && zero(it.getUnitPrice());
    }

    private static boolean zero(BigDecimal v) { return v == null || v.signum() == 0; }

    static BigDecimal nz(BigDecimal v) { return v == null ? BigDecimal.ZERO : v; }

    static String yen(BigDecimal v) {
        BigDecimal x = nz(v).setScale(0, RoundingMode.HALF_UP);
        return (x.signum() < 0 ? "−¥" : "¥") + fmt("#,##0").format(x.abs());
    }

    private static String num0(BigDecimal v) { return fmt("#,##0").format(nz(v).setScale(0, RoundingMode.HALF_UP)); }

    static String qty(BigDecimal v) { return fmt("#,##0.0#").format(nz(v)); }

    static String price(BigDecimal v) { return fmt("#,##0.##").format(nz(v)); }

    /** 1,000 kg 以上は t（小数 1 桁）、未満は kg。 */
    static String weight(BigDecimal kg) {
        if (kg.compareTo(BigDecimal.valueOf(1000)) >= 0) {
            return fmt("#,##0.0").format(kg.divide(BigDecimal.valueOf(1000), 1, RoundingMode.HALF_UP)) + " t";
        }
        return fmt("#,##0.#").format(kg) + " kg";
    }

    private static DecimalFormat fmt(String pattern) {
        return new DecimalFormat(pattern, DecimalFormatSymbols.getInstance(Locale.JAPAN));
    }

    static String join(List<Run> runs) {
        StringBuilder sb = new StringBuilder();
        for (Run r : runs) sb.append(r.text());
        return sb.toString();
    }

    private static ObjectNode plain(String text) {
        return JSON.createObjectNode().put("type", "plain_text").put("text", text).put("emoji", true);
    }

    static ObjectNode header(String text) {
        ObjectNode h = JSON.createObjectNode().put("type", "header");
        h.set("text", plain(text));
        return h;
    }

    static ObjectNode divider() {
        return JSON.createObjectNode().put("type", "divider");
    }

    static ObjectNode context(String text) {
        ObjectNode c = JSON.createObjectNode().put("type", "context");
        c.putArray("elements").add(plain(text));
        return c;
    }

    /** 各行を改行でつないだ 1 つの rich_text。太字は style.bold（星号を本文に入れない）。 */
    static ObjectNode richText(List<List<Run>> lines) {
        ObjectNode rt = JSON.createObjectNode().put("type", "rich_text");
        ObjectNode sec = rt.putArray("elements").addObject().put("type", "rich_text_section");
        ArrayNode els = sec.putArray("elements");
        for (int i = 0; i < lines.size(); i++) {
            List<Run> runs = new ArrayList<>(lines.get(i));
            if (i < lines.size() - 1) runs.add(Run.p("\n"));
            for (Run r : runs) {
                if (r.text().isEmpty()) continue;
                ObjectNode t = els.addObject().put("type", "text").put("text", r.text());
                if (r.bold() || r.strike()) {
                    ObjectNode st = t.putObject("style");
                    if (r.bold()) st.put("bold", true);
                    if (r.strike()) st.put("strike", true);
                }
            }
        }
        return rt;
    }
}
