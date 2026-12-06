package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.entity.CashDeposit;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/**
 * ② の記録の行（V168・草稿 v3）を読む・書く純関数。
 *
 * <p>1 件の記録＝面額ごとの行（入れる +1 ／取り出す −1 ・枚数 &gt; 0）。行は配列から外さない（消すは {@code deletedAt} を書くだけ）
 * ので、行の番号（配列の位置）は変わらない。{@code amount} と {@code yen_*} は<b>生きている行の差し引き</b>を毎回書き直す ——
 * 日結・税理士の経費帳・統計は今までどおり {@code yen_*}・{@code amount} だけを読めばよい。</p>
 *
 * <p>V168 より前の行（{@code entry_lines} が NULL）は {@code yen_*} の 0 でない面額をそのまま行として読む
 * （正＝入れる・負＝取り出す）。内訳の無い旧行（yen_* が全部 NULL）は行が 0 本 —— 行の操作はできず、まるごとの取消だけ。</p>
 */
final class CashReplenishLines {

    private CashReplenishLines() {
    }

    static final String IN = "IN";
    static final String OUT = "OUT";
    static final String EXCHANGE = "EXCHANGE";

    private static final ObjectMapper JSON = new ObjectMapper();

    /** 1 行。{@code d}=面額（円）・{@code s}=+1 入れる／−1 取り出す・{@code n}=枚数（&gt;0） */
    static final class Line {
        public int d;
        public int s;
        public int n;
        public String deletedAt;
        public String deletedBy;

        Line() {
        }

        Line(int d, int s, int n) {
            this.d = d;
            this.s = s;
            this.n = n;
        }

        boolean live() {
            return deletedAt == null;
        }

        int index() {
            for (int i = 0; i < CashReplenishService.VALUES.length; i++) {
                if (CashReplenishService.VALUES[i] == d) return i;
            }
            return -1;
        }
    }

    /** 行を読む（V168 より前の行は yen_* から導く） */
    static List<Line> of(CashDeposit row) {
        if (row.getEntryLines() != null && !row.getEntryLines().isBlank()) {
            try {
                List<Line> lines = JSON.readValue(row.getEntryLines(), new TypeReference<List<Line>>() {
                });
                return lines == null ? new ArrayList<>() : new ArrayList<>(lines);
            } catch (JsonProcessingException e) {
                throw new IllegalStateException("② の記録の行が読めません: id=" + row.getId(), e);
            }
        }
        List<Line> out = new ArrayList<>();
        int[] c = CashReplenishService.countsOf(row);
        for (int i = 0; i < c.length; i++) {
            if (c[i] != 0) out.add(new Line(CashReplenishService.VALUES[i], c[i] > 0 ? 1 : -1, Math.abs(c[i])));
        }
        return out;
    }

    /** 増分（正負可）から行を作る（累計の更新・旧い訂正の経路）。入れるを先・取り出すを後に並べる */
    static List<Line> fromDelta(int[] delta) {
        List<Line> out = new ArrayList<>();
        for (int i = 0; i < delta.length; i++) {
            if (delta[i] > 0) out.add(new Line(CashReplenishService.VALUES[i], 1, delta[i]));
        }
        for (int i = 0; i < delta.length; i++) {
            if (delta[i] < 0) out.add(new Line(CashReplenishService.VALUES[i], -1, -delta[i]));
        }
        return out;
    }

    /** 入れる・取り出すの枚数から行を作る（記録を追加） */
    static List<Line> fromInOut(int[] in, int[] out) {
        List<Line> lines = new ArrayList<>();
        for (int i = 0; i < in.length; i++) {
            if (in[i] > 0) lines.add(new Line(CashReplenishService.VALUES[i], 1, in[i]));
        }
        for (int i = 0; i < out.length; i++) {
            if (out[i] > 0) lines.add(new Line(CashReplenishService.VALUES[i], -1, out[i]));
        }
        return lines;
    }

    /** 生きている行の差し引き枚数（面額ごと） */
    static int[] net(List<Line> lines) {
        int[] t = new int[CashReplenishService.KEYS.length];
        for (Line l : lines) {
            int i = l.index();
            if (l.live() && i >= 0) t[i] += l.s * l.n;
        }
        return t;
    }

    static long amountOf(int[] net) {
        long a = 0;
        for (int i = 0; i < net.length; i++) a += (long) net[i] * CashReplenishService.VALUES[i];
        return a;
    }

    /** 記録の種類（V168 より前の行は符号で読む: 全部＋＝入れる・全部−＝取り出す・混在＝両替） */
    static String kindOf(CashDeposit row, List<Line> lines) {
        if (row.getEntryKind() != null) return row.getEntryKind();
        boolean pos = false, neg = false;
        for (Line l : lines) {
            if (l.s > 0) pos = true;
            else neg = true;
        }
        if (pos && neg) return EXCHANGE;
        if (neg) return OUT;
        if (pos) return IN;
        // 内訳の無い旧行は金額の符号で
        return row.getAmount() != null && row.getAmount().signum() < 0 ? OUT : IN;
    }

    static String toJson(List<Line> lines) {
        try {
            return JSON.writeValueAsString(lines);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 行を書き込む形へ: entry_lines・yen_*（差し引き）・amount を row に入れる */
    static void apply(CashDeposit row, List<Line> lines) {
        int[] net = net(lines);
        row.setEntryLines(toJson(lines));
        CashReplenishService.setCounts(row, net);
        row.setAmount(BigDecimal.valueOf(amountOf(net)));
    }
}
