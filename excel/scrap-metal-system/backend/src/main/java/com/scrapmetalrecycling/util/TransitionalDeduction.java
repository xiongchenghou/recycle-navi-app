package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.List;

/**
 * 情報未提供の仕入れで、<b>控除できない消費税相当額を買取価格から差し引く</b>額を出す（裁定 E-6）。
 *
 * <h2>なぜ引き算ではなく方程式なのか（裁定 36-4）</h2>
 * <p>仕入は<b>内税 10% 固定</b>。控除不可額をそのまま合計から引くと、引いた後の合計から
 * 逆算される消費税も一緒に減るので、<b>引いた額と会社が実際に失う額が一致しない</b>
 * （毎回数十円ずつ会社が多く取る形になる）。だから「引いた後に会社の負担がちょうど零になる額」を
 * 解いて出す。</p>
 *
 * <p>控除割合を r（%）、税込合計を T とすると、引いた後の合計 A は</p>
 * <pre>
 *   A = T × 1100 / (1200 − r)
 * </pre>
 * <p>で、差し引く額は X = T − A。導出は A + X = T かつ X = (A × 10/110) × (1 − r/100)
 * を解いたもの（後者が「引いた額 ＝ 引いた後の消費税のうち控除できない分」）。</p>
 *
 * <h2>端数は 5 円の倍数へ向下（裁定 69-2）</h2>
 * <p>A を 5 円の倍数へ<b>向下</b>取整し、X はその差として出す。1 伝票あたり最大 4 円、
 * <b>会社が負担する</b>側へ倒れる。既存の {@link SlipTaxCalculator#roundDownToFive} と
 * 同じ向き・同じ実装を使う（現金の受け渡しで 1 円玉を出さないための規則）。</p>
 *
 * <h2>🔴 割合は「取引日」で引く（裁定 65-3）</h2>
 * <p>作廃して起こし直しても、割合は<b>元の取引日</b>で決まる。荷を受けた日・金を払った日が
 * その日だからで、月をまたいだ訂正で金額が動かないための規則でもある。</p>
 *
 * <p>⚠️ 日付は呼び出し側が <b>JST で</b>決めて渡すこと。SQL の {@code CURRENT_DATE} を使うと
 * RDS が UTC なので JST 00:00〜09:00 が 1 日前を指す。</p>
 */
public final class TransitionalDeduction {

    private TransitionalDeduction() {
    }

    /**
     * 控除割合の段（令和8年度税制改正<b>後</b>の 5 段）。
     *
     * <p>🔴 改正前は 80% → 50% → 0% の 3 段だった。<b>3 段の表を見たら、それは古い。</b>
     * 学習データが改正前で止まっている相手（人・模型どちらも）はここを「直して」くるので、
     * 変えるときは必ず一次情報に当たること。</p>
     *
     * <p>{@code until} はその割合が<b>適用される最後の日</b>。</p>
     */
    public record Tier(LocalDate until, int ratePercent) {}

    /** 段の表。⚠️ 日付順に並んでいることが前提（{@link #ratePercent} が上から見る）。 */
    static final List<Tier> TIERS = List.of(
            new Tier(LocalDate.of(2026, 9, 30), 80),
            new Tier(LocalDate.of(2028, 9, 30), 70),
            new Tier(LocalDate.of(2030, 9, 30), 50),
            new Tier(LocalDate.of(2031, 9, 30), 30));

    /** 表のどの段にも入らない日（2031-10-01 以降）＝ 控除できない。 */
    static final int RATE_AFTER_LAST_TIER = 0;

    /**
     * 結果一式。
     *
     * @param ratePercent      控除割合（%）。取引日から引いたもの
     * @param shortfallPercent 控除できない割合（%）＝ 100 − ratePercent。
     *                         紙に「消費税 13,171 の 20%」と書くときの 20（裁定 64-0）
     * @param deduction        差し引く額（X）。0 以上
     * @param totalAfter       差し引いた後の税込合計（A）。<b>必ず 5 円の倍数</b>
     * @param taxAfter         A から逆算した内消費税。紙の「消費税 NN の MM%」の NN
     */
    public record Result(int ratePercent, int shortfallPercent,
                         BigDecimal deduction, BigDecimal totalAfter, BigDecimal taxAfter) {

        /** 差し引きが起きなかった（額が 0 以下、または割合が 100%）。 */
        public boolean isNoop() {
            return deduction.signum() == 0;
        }
    }

    /** 取引日に当たる控除割合（%）。 */
    public static int ratePercent(LocalDate transactionDate) {
        if (transactionDate == null) {
            throw new IllegalArgumentException("取引日が指定されていません");
        }
        for (Tier tier : TIERS) {
            // 期限「当日」はその段に入る（裁定 4-4a の「〜2026-09-30 80%」）
            if (!transactionDate.isAfter(tier.until())) {
                return tier.ratePercent();
            }
        }
        return RATE_AFTER_LAST_TIER;
    }

    /**
     * 差し引く額を出す。
     *
     * @param totalIncludingTax 税込合計（差し引く前）。null・0 以下なら何もしない
     * @param transactionDate   伝票の取引日（JST）
     */
    public static Result compute(BigDecimal totalIncludingTax, LocalDate transactionDate) {
        int rate = ratePercent(transactionDate);
        BigDecimal total = totalIncludingTax == null ? BigDecimal.ZERO : totalIncludingTax;

        // 値引き行だらけで合計が 0 以下の伝票では何もしない。控除できない税も無いので
        // 差し引く理由が無く、負の額を「引く」と客の受取が増えてしまう
        if (total.signum() <= 0 || rate >= 100) {
            return new Result(rate, 100 - rate, BigDecimal.ZERO,
                    SlipTaxCalculator.roundDownToFive(total),
                    SlipTaxCalculator.internalTax(total));
        }

        BigDecimal exactAfter = total.multiply(new BigDecimal("1100"))
                .divide(new BigDecimal(1200 - rate), 6, RoundingMode.HALF_UP);
        BigDecimal after = SlipTaxCalculator.roundDownToFive(exactAfter);
        return new Result(rate, 100 - rate, total.subtract(after), after,
                SlipTaxCalculator.internalTax(after));
    }
}
