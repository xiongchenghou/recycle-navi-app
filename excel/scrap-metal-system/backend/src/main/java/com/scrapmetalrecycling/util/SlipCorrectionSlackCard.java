package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.util.SlipSlackCard.Run;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * Slack の伝票訂正カード（大王 2026-10-19 草稿 v1 https://claude.ai/artifact/XN791Z7daurjwuatBkwYhd 点頭・RULINGS 99）。
 *
 * <p>Incoming Webhook は送った物を直せも消せもしない。だから伝票カードを送った後に
 * 作廃・印刷取消・削除・印刷後の訂正が起きたら、同じチャネルへ<b>赤い訂正カード</b>を足す。
 * 原カードには触らない（触れない）。送るかどうか（原カードが本当に届いたか）は呼び側が台帳で決める。</p>
 *
 * <p>表記は伝票カードと同じ作法（裁定 97: 星号を使わない・環境名を出さない）。旧い値は rich_text の
 * 取り消し線。累計は「訂正した後の今」の数（作廃・取消・削除した伝票は入らない）。</p>
 */
public final class SlipCorrectionSlackCard {

    private SlipCorrectionSlackCard() {}

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final DateTimeFormatter MD_HM = DateTimeFormatter.ofPattern("M/d HH:mm");
    private static final DateTimeFormatter HM = DateTimeFormatter.ofPattern("HH:mm");
    static final String CORRECTION_COLOR = "#e01e3c";
    /** 変わった明細は 5 行まで、残りは「ほか N 行」 */
    static final int MAX_DIFF_LINES = 5;

    public enum Kind {
        VOID("⚠️", "作廃", "この伝票は無効になりました"),
        CANCEL_PRINT("↩️", "印刷取消", "印刷を取り消しました。印刷し直したら新しいカードを送ります"),
        DELETE("🗑", "削除", "この伝票は削除されました"),
        /** 作廃を取り消して印刷済みへ戻した（大王 10-19 問答卡・Codex 査読 P1） */
        RESTORE("♻️", "復元", "作廃を取り消しました。この伝票は有効に戻りました"),
        EDIT("✏️", "訂正", null);

        final String icon;
        final String label;
        final String note;

        Kind(String icon, String label, String note) {
            this.icon = icon;
            this.label = label;
            this.note = note;
        }
    }

    /** 訂正した後の今の累計（同じ区分・作廃と未印刷を除く）。null の欄は出さない。 */
    public record Totals(Integer dayCount, BigDecimal dayAmount, BigDecimal monthAmount) {
        public static Totals empty() { return new Totals(null, null, null); }
    }

    /**
     * @param slip           いまの伝票（作廃・取消・削除は消える前の中身、訂正は直した後）
     * @param before         訂正の前（原カードに載った中身）。EDIT だけ
     * @param originalCardAt 原カードを送った時刻（＝その版の印刷時刻）
     * @param operator       操作した人（取れなければ null）
     * @param at             操作した時刻
     * @param reason         理由（作廃・削除。無ければ null で行ごと出さない）
     */
    public record Event(Kind kind, SlipDTO slip, SlipDTO before, LocalDateTime originalCardAt,
                        String operator, LocalDateTime at, String reason) {}

    public static SlipSlackCard.Card build(Event e, Totals totals) {
        return build(e, totals, JstBusinessDate.today());
    }

    /** {@code today} は「送る日」（JST）。試験から日を固定するため分けてある。 */
    static SlipSlackCard.Card build(Event e, Totals totals, java.time.LocalDate today) {
        if (totals == null) totals = Totals.empty();
        SlipDTO slip = e.slip();
        boolean sale = SlipSlackCard.isSale(slip);
        String kindLabel = sale ? "販売" : "買取";
        BigDecimal now = SlipSlackCard.nz(slip.getTotalAmount());
        BigDecimal old = e.before() != null ? SlipSlackCard.nz(e.before().getTotalAmount()) : now;

        String title = e.kind() == Kind.EDIT
                ? e.kind().icon + " " + e.kind().label + " " + SlipSlackCard.yen(old) + " → " + SlipSlackCard.yen(now)
                : e.kind().icon + " " + e.kind().label + " " + SlipSlackCard.yen(now);

        ArrayNode blocks = JSON.createArrayNode();
        String note = e.kind() == Kind.EDIT ? "印刷後に内容が変わりました（" + signedYen(now.subtract(old)) + "）" : e.kind().note;
        // 裁定 366 ⑧: 伝票カードと同じ並び。何が起きたかは色帯の一番上に太字・訂正後の累計は一番下の灰字。
        blocks.add(SlipSlackCard.richText(List.of(List.of(Run.b((sale ? "🟠 販売" : "🔵 買取") + "　" + note)))));

        List<List<Run>> body = new ArrayList<>();
        body.add(List.of(Run.b(SlipSlackCard.nameOf(slip)), Run.p(" 様")));
        String orig = e.originalCardAt() == null ? null : "原カード " + MD_HM.format(e.originalCardAt());
        switch (e.kind()) {
            case VOID, DELETE -> body.add(withPrefix(orig, List.of(Run.p("金額 "), Run.s(SlipSlackCard.yen(now)), Run.p(" → ¥0"))));
            case CANCEL_PRINT -> body.add(withPrefix(orig, List.of(Run.p("累計から " + SlipSlackCard.yen(now) + " を外しました"))));
            case RESTORE -> body.add(withPrefix(orig, List.of(Run.p("累計に " + SlipSlackCard.yen(now) + " を戻しました"))));
            case EDIT -> { }
        }
        blocks.add(SlipSlackCard.richText(body));

        if (e.kind() == Kind.EDIT && e.before() != null) {
            Diff d = diff(e.before(), slip);
            List<List<Run>> lines = new ArrayList<>();
            if (!d.lines().isEmpty()) {
                lines.add(List.of(Run.b("変わった明細")));
                lines.addAll(d.lines());
            }
            lines.add(List.of(Run.p("合計 "), Run.s(SlipSlackCard.yen(old)), Run.p(" → "), Run.b(SlipSlackCard.yen(now))));
            BigDecimal payOld = payable(e.before()), payNew = payable(slip);
            if (payOld != null || payNew != null) {
                BigDecimal po = payOld != null ? payOld : old, pn = payNew != null ? payNew : now;
                lines.add(List.of(Run.p("お支払額 "), Run.s(SlipSlackCard.yen(po)), Run.p(" → "), Run.b(SlipSlackCard.yen(pn))));
            }
            blocks.add(SlipSlackCard.richText(lines));
            List<String> foot = new ArrayList<>();
            if (d.unchanged() > 0) foot.add("変わっていない明細 " + d.unchanged() + " 行は省略");
            if (orig != null) foot.add(orig);
            if (!foot.isEmpty()) blocks.add(SlipSlackCard.context(String.join(" ・ ", foot)));
        }

        List<List<Run>> who = new ArrayList<>();
        String byLine = "🖊 " + e.kind().label + "："
                + (e.operator() == null || e.operator().isBlank() ? "" : e.operator().strip() + " ")
                + (e.at() == null ? "" : HM.format(e.at()));
        who.add(List.of(Run.p(byLine.strip())));
        if (e.reason() != null && !e.reason().isBlank()) who.add(List.of(Run.p("理由：" + e.reason().strip())));
        blocks.add(SlipSlackCard.richText(who));
        List<String> totalLines = totalHeaders(totals);
        if (!totalLines.isEmpty()) {
            blocks.add(SlipSlackCard.divider());
            for (String h : totalLines) blocks.add(SlipSlackCard.context(h));
        }

        String amountPart = e.kind() == Kind.EDIT
                ? SlipSlackCard.yen(old) + "→" + SlipSlackCard.yen(now) : SlipSlackCard.yen(now);
        // 通知（ロック画面）の本文は伝票カードと同じ並び（裁定 365）: 1 行目「【作廃】買取 ¥ 名 様」・2 行目に番号と原カードの時刻。
        // 「第N件」は付けない —— Totals の件数は訂正した後の本日の件数で、この伝票が何件目かではない。
        List<String> second = new ArrayList<>();
        if (slip.getSlipNo() != null) second.add("No." + slip.getSlipNo());
        String fallback = SlipSlackCard.lockScreenText(
                "【" + e.kind().label + "】" + kindLabel + " " + amountPart + " " + SlipSlackCard.nameOf(slip) + " 様",
                slip, today, second,
                e.originalCardAt() == null ? null : "原カード " + HM.format(e.originalCardAt()));

        ObjectNode payload = JSON.createObjectNode();
        payload.put("text", fallback);
        // 伝票カードと同じく一番上に取引日と番号（10-20 v5 B）。番号は見出しから外した。
        ArrayNode top = payload.putArray("blocks");
        top.add(SlipSlackCard.richText(List.of(SlipSlackCard.dateLine(slip))));
        top.add(SlipSlackCard.header(title));
        ObjectNode att = payload.putArray("attachments").addObject();
        att.put("color", CORRECTION_COLOR);
        att.put("fallback", fallback);
        att.set("blocks", blocks);

        StringBuilder plain = new StringBuilder(fallback);
        for (String h : totalHeaders(totals)) plain.append("\n").append(h);
        try {
            return new SlipSlackCard.Card(sale ? SlipSlackCard.ROUTE_SALE : SlipSlackCard.ROUTE_PURCHASE,
                    plain.toString(), JSON.writeValueAsString(payload));
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** 一番下の灰字:「📉 訂正後 本日 第 42 件 ・ ¥1,665,265」（裁定 366 で大見出しから降ろした・「🗓 今月」は 10-20 v5 B で外した）。 */
    static List<String> totalHeaders(Totals t) {
        List<String> out = new ArrayList<>();
        if (t.dayCount() != null || t.dayAmount() != null) {
            StringBuilder sb = new StringBuilder("📉 訂正後 本日");
            if (t.dayCount() != null) sb.append(" 第 ").append(t.dayCount()).append(" 件");
            if (t.dayAmount() != null) sb.append(t.dayCount() != null ? " ・ " : " ").append(SlipSlackCard.yen(t.dayAmount()));
            out.add(sb.toString());
        }
        return out;
    }

    /**
     * 印刷後の訂正として知らせる値打ちがあるか（大王 10-19 c: 金額か明細が変わったときだけ。備考だけは送らない）。
     * 明細は 品名・正味・単価・金額・行数 を見る。
     */
    public static boolean amountOrItemsChanged(SlipDTO before, SlipDTO after) {
        if (before == null || after == null) return false;
        if (SlipSlackCard.nz(before.getTotalAmount()).compareTo(SlipSlackCard.nz(after.getTotalAmount())) != 0) return true;
        List<SlipItemDTO> a = items(before), b = items(after);
        if (a.size() != b.size()) return true;
        for (int i = 0; i < a.size(); i++) {
            if (!sameName(a.get(i), b.get(i)) || !sameValues(a.get(i), b.get(i))) return true;
        }
        return false;
    }

    record Diff(List<List<Run>> lines, int unchanged) {}

    /** 同じ品名どうしを上から対にする。値が違えば 🔁、相手が無い旧行は ➖、新行は ➕。 */
    static Diff diff(SlipDTO before, SlipDTO after) {
        List<SlipItemDTO> olds = items(before), news = new ArrayList<>(items(after));
        List<List<Run>> changed = new ArrayList<>();
        int unchanged = 0;
        List<SlipItemDTO> removed = new ArrayList<>();
        for (SlipItemDTO o : olds) {
            SlipItemDTO match = null;
            for (SlipItemDTO n : news) {
                if (sameName(o, n)) { match = n; break; }
            }
            if (match == null) { removed.add(o); continue; }
            news.remove(match);
            if (sameValues(o, match)) unchanged++;
            else changed.add(changedLine(o, match));
        }
        for (SlipItemDTO o : removed) {
            changed.add(List.of(Run.p("➖ " + name(o) + " " + quantity(o) + " ＝ "), Run.s(SlipSlackCard.yen(o.getAmount())),
                    Run.p("（行を削除）")));
        }
        for (SlipItemDTO n : news) {
            changed.add(List.of(Run.p("➕ " + name(n) + " " + quantity(n) + " ＝ "), Run.b(SlipSlackCard.yen(n.getAmount())),
                    Run.p("（追加）")));
        }
        if (changed.size() > MAX_DIFF_LINES) {
            int rest = changed.size() - MAX_DIFF_LINES;
            changed = new ArrayList<>(changed.subList(0, MAX_DIFF_LINES));
            changed.add(List.of(Run.p("ほか " + rest + " 行")));
        }
        return new Diff(changed, unchanged);
    }

    private static List<Run> changedLine(SlipItemDTO o, SlipItemDTO n) {
        List<Run> r = new ArrayList<>();
        r.add(Run.p("🔁 " + name(n) + "\n　"));
        if (!SlipSlackCard.isAdjustmentRow(n)) {
            String unit = UnitRule.effective(n.getUnit(), n.getProductName());
            if (!eq(o.getNetWeight(), n.getNetWeight())) {
                r.add(Run.s(SlipSlackCard.qty(o.getNetWeight()) + " " + unit));
                r.add(Run.p(" → "));
                r.add(Run.b(SlipSlackCard.qty(n.getNetWeight()) + " " + unit));
            } else {
                r.add(Run.p(SlipSlackCard.qty(n.getNetWeight()) + " " + unit));
            }
            r.add(Run.p(" × "));
            if (!eq(o.getUnitPrice(), n.getUnitPrice())) {
                r.add(Run.s("¥" + SlipSlackCard.price(o.getUnitPrice())));
                r.add(Run.p(" → "));
                r.add(Run.b("¥" + SlipSlackCard.price(n.getUnitPrice())));
            } else {
                r.add(Run.p("¥" + SlipSlackCard.price(n.getUnitPrice())));
            }
            r.add(Run.p(" ＝ "));
        }
        if (!eq(o.getAmount(), n.getAmount())) {
            r.add(Run.s(SlipSlackCard.yen(o.getAmount())));
            r.add(Run.p(" → "));
        }
        r.add(Run.b(SlipSlackCard.yen(n.getAmount())));
        return r;
    }

    /** 現金・1 枚もの・印紙の対象なら印紙代を引いた額（伝票カードの「お支払額」と同じ口径）。それ以外は null。 */
    static BigDecimal payable(SlipDTO s) {
        if (SlipSlackCard.isSale(s)) return null;
        BigDecimal total = SlipSlackCard.nz(s.getTotalAmount());
        boolean bundled = s.getContinuationOfSlipId() != null || s.getSplitGroupKey() != null;
        if ("CASH".equals(s.getPaymentMethod()) && !bundled && StampDutyRule.required(total)) {
            return total.subtract(StampDutyRule.DEDUCTION);
        }
        return null;
    }

    private static String quantity(SlipItemDTO it) {
        if (SlipSlackCard.isAdjustmentRow(it)) return "";
        return SlipSlackCard.qty(it.getNetWeight()) + " " + UnitRule.effective(it.getUnit(), it.getProductName())
                + " × ¥" + SlipSlackCard.price(it.getUnitPrice());
    }

    private static List<Run> withPrefix(String orig, List<Run> rest) {
        List<Run> l = new ArrayList<>();
        if (orig != null) l.add(Run.p(orig + " ・ "));
        l.addAll(rest);
        return l;
    }

    private static List<SlipItemDTO> items(SlipDTO s) {
        return s.getItems() == null ? List.of() : s.getItems();
    }

    private static String name(SlipItemDTO it) {
        return it.getProductName() == null || it.getProductName().isBlank() ? "（品名なし）" : it.getProductName().strip();
    }

    private static boolean sameName(SlipItemDTO a, SlipItemDTO b) {
        return name(a).equals(name(b));
    }

    private static boolean sameValues(SlipItemDTO a, SlipItemDTO b) {
        return eq(a.getNetWeight(), b.getNetWeight()) && eq(a.getUnitPrice(), b.getUnitPrice()) && eq(a.getAmount(), b.getAmount());
    }

    private static boolean eq(BigDecimal a, BigDecimal b) {
        if (a == null || b == null) return Objects.equals(a == null ? null : a.signum() == 0 ? null : a,
                b == null ? null : b.signum() == 0 ? null : b);
        return a.compareTo(b) == 0;
    }

    private static String signedYen(BigDecimal diff) {
        if (diff.signum() == 0) return "±¥0";
        return diff.signum() > 0 ? "+" + SlipSlackCard.yen(diff) : SlipSlackCard.yen(diff);
    }
}
