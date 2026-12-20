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
import java.util.Map;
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
     * @param shopPrices    品目 id → 伝票の時点の店頭価格（買取＝商品の買値・販売＝売値。裁定 366 ⑦）。無い品目は載せない
     */
    public record Context(Integer dayCount, BigDecimal dayAmount, BigDecimal dayWeightKg,
                          BigDecimal lastWeekAmount, Integer visits, Integer yearVisits,
                          BigDecimal yearAmount, LocalDateTime prevVisitAt,
                          Integer newCustomersToday, Integer newCustomersMonth,
                          String customerKind, boolean forcedPrint, Integer allVisits,
                          BigDecimal monthAmount, Map<Long, BigDecimal> shopPrices) {
        public Context {
            shopPrices = shopPrices == null ? Map.of() : Map.copyOf(shopPrices);
        }

        /** 店頭価格を持たない形（店頭の印は出ない）。 */
        public Context(Integer dayCount, BigDecimal dayAmount, BigDecimal dayWeightKg,
                       BigDecimal lastWeekAmount, Integer visits, Integer yearVisits,
                       BigDecimal yearAmount, LocalDateTime prevVisitAt,
                       Integer newCustomersToday, Integer newCustomersMonth,
                       String customerKind, boolean forcedPrint, Integer allVisits,
                       BigDecimal monthAmount) {
            this(dayCount, dayAmount, dayWeightKg, lastWeekAmount, visits, yearVisits, yearAmount, prevVisitAt,
                    newCustomersToday, newCustomersMonth, customerKind, forcedPrint, allVisits, monthAmount, Map.of());
        }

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
        List<List<Run>> items = itemLines(slip, sale, ctx.shopPrices());
        List<List<Run>> pay = payLines(slip, sale, total);
        String progress = progressLine(ctx, sale);

        // 裁定 366（大王 12-20 点頭・草稿 https://claude.ai/artifact/VjY43dHdBXQDncpmbLceb8「改进版」）:
        // 札 → 客の 1 行 → 付け方 → 明細 1 品目 1 行 → 支払 1 行 → 一番下に本日の累計の灰字。
        // 大きい字は上の「第N件 買取 ¥金額」1 つだけ（本日累計を大見出しにすると、この伝票の金額と打ち合う）。
        ArrayNode blocks = JSON.createArrayNode();
        // 要る事（テスト・強制印刷・初めて・高額）は一番上に太字で 1 行。Slack の rich_text は色を付けられないので絵文字＋太字。
        if (!badges.isEmpty()) blocks.add(richText(List.of(List.of(Run.b(String.join("　", badges))))));

        List<Run> who = new ArrayList<>(List.of(Run.b(nameOf(slip)), Run.p(" 様")));
        List<String> whoSub = new ArrayList<>();
        if (sub != null) whoSub.add(sub);
        String year = yearLabel(ctx);
        if (year != null) whoSub.add(year);
        if (!whoSub.isEmpty()) who.add(Run.p("　" + String.join("・", whoSub)));
        blocks.add(richText(List.of(who)));
        if (!chips.isEmpty()) blocks.add(context(String.join("　　", chips)));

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
        if (progress != null) {
            blocks.add(divider());
            blocks.add(context(progress));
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
        // 手機の通知（ロック画面）は message に blocks が在るとその先頭の block を読み、text を読まない
        // （12-20 本番の画面で実測: ロック画面に日付の行が出た）。だから top-level に blocks を置かず、
        // 上 2 行は text にする —— 通知も画面もこの 2 行が一番上（12-20 問答卡 B「普通粗体两行」）。
        // 取引日と番号の行（10-20 v5 B）は色帯の中の一番上へ移した。
        ObjectNode payload = JSON.createObjectNode();
        payload.put("text", messageText(fallback));
        blocks.insert(0, richText(List.of(dateLine(slip))));
        ObjectNode att = payload.putArray("attachments").addObject();
        att.put("color", sale ? SALE_COLOR : PURCHASE_COLOR);
        att.put("fallback", fallback);
        att.set("blocks", blocks);

        StringBuilder plain = new StringBuilder(fallback);
        if (!badges.isEmpty()) plain.append("\n").append(String.join(" ", badges));
        plain.append("\n").append(join(who));
        if (!chips.isEmpty()) plain.append("\n").append(String.join(" ", chips));
        for (List<Run> l : items) plain.append("\n").append(join(l));
        for (List<Run> l : pay) plain.append("\n").append(join(l));
        if (progress != null) plain.append("\n").append(progress);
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
     * 一番上の 1 行:「2026年10月20日（火） 10:15　No.100245」（日付と時刻だけ太字）。取引日が無ければ番号だけ（日付を偽らない）。
     * 時刻は取引日時（Web の伝票は最初に保存した時刻・送信時刻ではない・大王 2026-10-27「每条消息都不知道是几点几分」）。
     * 秒は裁定 366（草稿「改进版」の 09:12）で落とし、時:分にした。
     * 訂正カードも同じ行を使う。番号が無ければ「No.null」を刷らず日付だけ、両方無ければ「No.—」
     * （空の rich_text は Slack が 400 で弾くので必ず 1 字は出す・A 査読 #1004）。
     */
    static List<Run> dateLine(SlipDTO slip) {
        String no = slip.getSlipNo() == null ? null : "No." + slip.getSlipNo();
        LocalDateTime d = slip.getTransactionDate();
        if (d == null) return List.of(Run.p(no == null ? "No.—" : no));
        String date = d.getYear() + "年" + d.getMonthValue() + "月" + d.getDayOfMonth() + "日（"
                + WEEKDAYS[d.getDayOfWeek().getValue() - 1] + "） " + HM.format(d);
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

    /**
     * message の text（通知と画面の一番上の 2 行）。太字の {@code *} は付けない —— 通知には飾りが効かず
     * 星号がそのまま出る（裁定 97・10-18 本番で露出）。Slack の決まりで {@code & < >} だけ実体参照にする。
     */
    static String messageText(String fallback) {
        return fallback.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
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
     * 明細: 1 品目 1 行「品名 42.5kg×1,180 ＝ ¥50,150」（裁定 366 ⑤・品名と金額だけ太字）。
     * Slack は右寄せができないので「＝」で金額をつなぐ。調整行（運賃など）は「品名 ¥金額」だけ。
     */
    static List<List<Run>> itemLines(SlipDTO slip, boolean sale) {
        return itemLines(slip, sale, Map.of());
    }

    /** 店頭価格と 5% 以上離れたら印を付ける（裁定 366 ⑦・上下どちらにも）。 */
    static final BigDecimal SHOP_PRICE_GAP = new BigDecimal("0.05");

    /**
     * 店頭価格（伝票の時点の商品マスタの買値／売値）と単価が 5% 以上違えば、その価格を返す。印を出さないなら null。
     * 店頭価格が無い・0 以下・単価が無い・品目 id が無い行は出さない（裁定 366 ⑦「没有标价的品目不标」）。
     */
    static BigDecimal shopPriceMark(SlipItemDTO it, Map<Long, BigDecimal> shopPrices) {
        if (it.getProductId() == null || it.getUnitPrice() == null || shopPrices == null) return null;
        BigDecimal shop = shopPrices.get(it.getProductId());
        if (shop == null || shop.signum() <= 0) return null;
        BigDecimal gap = it.getUnitPrice().subtract(shop).abs();
        return gap.compareTo(shop.multiply(SHOP_PRICE_GAP)) >= 0 ? shop : null;
    }

    static List<List<Run>> itemLines(SlipDTO slip, boolean sale, Map<Long, BigDecimal> shopPrices) {
        List<List<Run>> lines = new ArrayList<>();
        if (slip.getItems() == null || slip.getItems().isEmpty()) return lines;
        for (SlipItemDTO it : slip.getItems()) {
            String name = it.getProductName() == null || it.getProductName().isBlank() ? "（品名なし）" : it.getProductName().strip();
            if (isAdjustmentRow(it)) {
                lines.add(List.of(Run.b(name), Run.p(" "), Run.b(yen(it.getAmount()))));
            } else {
                String unit = UnitRule.effective(it.getUnit(), it.getProductName());
                List<Run> line = new ArrayList<>(List.of(Run.b(name),
                        Run.p(" " + qty(it.getNetWeight()) + unit + "×" + price(it.getUnitPrice()) + " ＝ "),
                        Run.b(yen(it.getAmount()))));
                BigDecimal shop = shopPriceMark(it, shopPrices);
                if (shop != null) {
                    line.add(Run.p("　"));
                    line.add(Run.b("⚠ 店頭 " + num0(shop)));
                }
                lines.add(line);
            }
        }
        return lines;
    }

    /**
     * 支払（裁定 366 ⑥）。買取は 1 行「合計 80.5 kg ・ お支払 ¥88,710（印紙 −200 込み）」で内税は書かない（手機では使わない）。
     * 販売は相手から受け取る金なので「小計」「消費税（外税）」「請求額（税込）」を残す。太字はお支払／請求額だけ。
     */
    static List<List<Run>> payLines(SlipDTO slip, boolean sale, BigDecimal total) {
        List<List<Run>> l = new ArrayList<>();
        String totalQty = com.scrapmetalrecycling.service.NotificationService.quantitySummary(slip);
        String qtyPart = totalQty == null || totalQty.isBlank() ? "" : " " + totalQty;
        boolean hasItems = slip.getItems() != null && !slip.getItems().isEmpty();
        if (sale) {
            if (hasItems) l.add(List.of(Run.p("小計" + qtyPart + " ・ "), Run.b(yen(subtotal(slip)))));
            BigDecimal tax = slip.getTaxAmount();
            String rate = slip.getTaxRate() != null ? " " + slip.getTaxRate().stripTrailingZeros().toPlainString() + "%" : "";
            if (tax != null) l.add(List.of(Run.p("消費税（外税" + rate + "） " + yen(tax))));
        }
        if (slip.getDeductionAmount() != null && slip.getDeductionAmount() > 0) {
            l.add(List.of(Run.p("情報未提供の差引 −" + yen(BigDecimal.valueOf(slip.getDeductionAmount())))));
        }
        if (sale) {
            l.add(List.of(Run.b("請求額（税込） " + yen(total))));
        } else {
            boolean bundled = slip.getContinuationOfSlipId() != null || slip.getSplitGroupKey() != null;
            boolean cash = "CASH".equals(slip.getPaymentMethod());
            List<Run> line = new ArrayList<>();
            line.add(Run.p("合計" + qtyPart + " ・ "));
            if (cash && !bundled && StampDutyRule.required(total)) {
                line.add(Run.b("お支払 " + yen(total.subtract(StampDutyRule.DEDUCTION))));
                line.add(Run.p("（印紙 −" + num0(StampDutyRule.DEDUCTION) + " 込み）"));
            } else {
                line.add(Run.b("お支払 " + yen(total)));
                if (cash && bundled) line.add(Run.p("（印紙は束の合計で判定）"));
            }
            l.add(line);
        }
        return l;
    }

    /**
     * 一番下の灰字 1 行「📈 本日 ¥2,384,500（先週同曜 +12%）・18.6 t」（裁定 366 ②・重量は買取だけ）。
     * 件数は上の大見出しへ移した。金額は同じ区分でこの伝票を含む。取れなければ出さない（0 と偽らない）。
     */
    static String progressLine(Context ctx, boolean sale) {
        List<String> p = new ArrayList<>();
        if (ctx.dayAmount() != null) {
            String cmp = lastWeekComparison(ctx.dayAmount(), ctx.lastWeekAmount());
            p.add(yen(ctx.dayAmount()) + (cmp == null ? "" : "（先週同曜 " + cmp + "）"));
        }
        if (!sale && ctx.dayWeightKg() != null && ctx.dayWeightKg().signum() > 0) p.add(weight(ctx.dayWeightKg()));
        return p.isEmpty() ? null : "📈 本日 " + String.join("・", p);
    }

    /** 客の行の後ろ「今年 ¥192万」（1 万未満は円のまま・万は切り捨て）。旧い底の「この客 今年」行を収めた（裁定 366 ④）。 */
    static String yearLabel(Context ctx) {
        BigDecimal y = ctx.yearAmount();
        if (y == null) return null;
        if (y.abs().compareTo(BigDecimal.valueOf(10000)) < 0) return "今年 " + yen(y);
        return "今年 " + (y.signum() < 0 ? "−¥" : "¥")
                + fmt("#,##0").format(y.abs().divide(BigDecimal.valueOf(10000), 0, RoundingMode.DOWN)) + "万";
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
