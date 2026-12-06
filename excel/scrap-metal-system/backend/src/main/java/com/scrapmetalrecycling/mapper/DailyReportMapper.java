package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.NewCustomerSql;
import com.scrapmetalrecycling.util.UnitSql;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 営業日報（#経営日報・大王 2026-10-18 草稿 v2）の集計。読むだけ。
 *
 * <p>母数は伝票カードと同じ: テストを除き、作廃（VOID）と保存だけ（SAVED）を除く。
 * 「いつまでの分か」は {@code asOf}（印刷時刻・無ければ取引日時）で切る ——
 * 19:00 の未締め版と先週同曜を同じ時刻で比べるため。重量は {@code net_weight}（gross は 0 の行がある）。</p>
 */
@Mapper
public interface DailyReportMapper {

    String LIVE = "COALESCE(s.is_test, FALSE) = FALSE AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') ";
    String RANGE = "s.transaction_date >= #{from} AND s.transaction_date < #{to} "
            + "AND COALESCE(s.printed_at, s.transaction_date) <= #{asOf} ";

    /** 区分（PURCHASE / SALE）ごとの件数・金額・正味重量。 */
    @Select("SELECT COALESCE(s.slip_type,'PURCHASE') AS slip_type, COUNT(*) AS cnt, "
            + "COALESCE(SUM(s.total_amount),0) AS amount, COALESCE(SUM(s.total_net_weight),0) AS weight "
            + "FROM slips s WHERE " + LIVE + "AND " + RANGE
            + "GROUP BY COALESCE(s.slip_type,'PURCHASE')")
    List<Map<String, Object>> sideTotals(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to,
                                         @Param("asOf") LocalDateTime asOf);

    /**
     * ホームの「今日の買取 kg」: 単位が kg の明細だけの正味重量（タイヤの「本」を kg に混ぜない）。
     * 単位は {@link UnitSql#EFFECTIVE_UNIT}（空なら品名で kg／本）。母数は {@link #sideTotals} の買取と同じ。
     */
    @Select("SELECT COALESCE(SUM(si.net_weight),0) FROM slip_items si JOIN slips s ON s.id = si.slip_id "
            + "WHERE " + LIVE + "AND " + RANGE + "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' "
            + "AND " + UnitSql.EFFECTIVE_UNIT + " = 'kg'")
    java.math.BigDecimal purchaseKgWeight(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to,
                                          @Param("asOf") LocalDateTime asOf);

    /** 買取の品目分類ごとの金額・正味重量（slip_items.category は記録時の控え・V12）。金額の大きい順。 */
    @Select("SELECT COALESCE(NULLIF(i.category,''),'未分類') AS category, COALESCE(SUM(i.amount),0) AS amount, "
            + "COALESCE(SUM(i.net_weight),0) AS weight FROM slip_items i JOIN slips s ON s.id = i.slip_id "
            + "WHERE " + LIVE + "AND " + RANGE + "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' "
            + "GROUP BY COALESCE(NULLIF(i.category,''),'未分類') ORDER BY 2 DESC")
    List<Map<String, Object>> purchaseCategories(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to,
                                                 @Param("asOf") LocalDateTime asOf);

    /**
     * 相場と単価（大王 2026-10-18 問答卡 ①「按金属类别比」）: 買取の品目分類ごとの平均買値の材料。
     * 分類は slip_items.category の控え（V12）で束ね、重量は net_weight。単価・重量が 0 以下の行（調整行・値引き）は外す。
     * metal ＝ その分類で今日売られた品目の相場金属（products.market_metal_type）の最頻値 —— 束ねる鍵ではなく、建値・LME を引く札。
     */
    @Select("SELECT COALESCE(NULLIF(i.category,''),'未分類') AS category, "
            + "SUM(i.amount) FILTER (WHERE i.net_weight > 0 AND i.unit_price > 0) AS priced_amount, "
            + "SUM(i.net_weight) FILTER (WHERE i.net_weight > 0 AND i.unit_price > 0) AS priced_weight, "
            + "MODE() WITHIN GROUP (ORDER BY p.market_metal_type) AS metal "
            + "FROM slip_items i JOIN slips s ON s.id = i.slip_id LEFT JOIN products p ON p.id = i.product_id "
            + "WHERE " + LIVE + "AND " + RANGE + "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' "
            + "GROUP BY COALESCE(NULLIF(i.category,''),'未分類') ORDER BY COALESCE(SUM(i.amount),0) DESC")
    List<Map<String, Object>> categoryUnitPrices(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to,
                                                 @Param("asOf") LocalDateTime asOf);

    /**
     * 金属ごとの自社建値（その日までの最新・市場参考の metals-api(LME) を除く＝{@link MarketPriceMapper#findLatestSelfQuoted} と同じ口径）。
     * 2026-10 時点で自社建値があるのは銅（JX金属）だけ。
     */
    @Select("SELECT DISTINCT ON (metal_type) metal_type, domestic_price FROM market_prices "
            + "WHERE COALESCE(source, '') <> 'metals-api(LME)' AND price_date <= #{date} AND domestic_price IS NOT NULL "
            + "ORDER BY metal_type, price_date DESC, id DESC")
    List<Map<String, Object>> selfQuotedAsOf(@Param("date") LocalDate date);

    /** 金属ごとの LME（metals-api）の直近 2 回（その日まで）。前日比はドル建て（為替を混ぜない）で取る。 */
    @Select("SELECT metal_type, price, rn FROM (SELECT metal_type, COALESCE(lme_price_usd, domestic_price) AS price, "
            + "ROW_NUMBER() OVER (PARTITION BY metal_type ORDER BY price_date DESC, id DESC) AS rn FROM market_prices "
            + "WHERE source = 'metals-api(LME)' AND price_date <= #{date}) t WHERE rn <= 2")
    List<Map<String, Object>> lmeLatestTwo(@Param("date") LocalDate date);

    /**
     * その日の客ごと（customer_id が無い伝票は 1 枚ずつ別の客）。
     * is_new ＝ その客の有効な伝票で最も早いものがこの日（区分を問わない・Excel 時代も数える＝カードの新規客と同じ口径）、
     * かつ老客の印（Excel の退避履歴・この日より前の建档）が無い（{@link NewCustomerSql}）。
     * kind ＝ 伝票の控え（V42）優先、無ければ今の主档。
     */
    @Select("SELECT s.customer_id, MAX(s.customer_name) AS name, "
            + "COALESCE(MAX(s.customer_category), MAX(c.customer_kind)) AS kind, "
            + "COALESCE(SUM(s.total_amount) FILTER (WHERE COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE'),0) AS buy_amount, "
            + "COUNT(*) AS cnt, "
            + "(s.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM slips p WHERE p.customer_id = s.customer_id "
            + "AND COALESCE(p.is_test, FALSE) = FALSE AND COALESCE(p.status,'SAVED') NOT IN ('VOID','SAVED') "
            + "AND COALESCE(p.printed_at, p.transaction_date) < #{from}) "
            + "AND " + NewCustomerSql.OPEN + "s.customer_id" + NewCustomerSql.MID + "#{from}" + NewCustomerSql.CLOSE + ") AS is_new "
            + "FROM slips s LEFT JOIN customers c ON c.id = s.customer_id "
            + "WHERE " + LIVE + "AND " + RANGE
            + "GROUP BY s.customer_id, CASE WHEN s.customer_id IS NULL THEN s.id END")
    List<Map<String, Object>> customers(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to,
                                        @Param("asOf") LocalDateTime asOf);

    /**
     * 買取の支払方法ごとの件数・金額（CASH / TRANSFER / MONTHLY / PAY_LATER）。
     * 日報は現金以外だけを使う —— 現金は日結と同じ実付額（{@code CashSpentService}・印紙控除後）で数える。
     */
    @Select("SELECT COALESCE(s.payment_method,'CASH') AS method, COUNT(*) AS cnt, COALESCE(SUM(s.total_amount),0) AS amount "
            + "FROM slips s WHERE " + LIVE + "AND " + RANGE + "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' "
            + "GROUP BY COALESCE(s.payment_method,'CASH')")
    List<Map<String, Object>> purchasePayments(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to,
                                               @Param("asOf") LocalDateTime asOf);

    /** 時間帯（取引日時の時）ごとの件数。 */
    @Select("SELECT CAST(EXTRACT(HOUR FROM s.transaction_date) AS INTEGER) AS h, COUNT(*) AS cnt "
            + "FROM slips s WHERE " + LIVE + "AND " + RANGE + "GROUP BY 1")
    List<Map<String, Object>> hourly(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to,
                                     @Param("asOf") LocalDateTime asOf);

    /**
     * 気をつける所: 強制印刷（署名なし）・作廃・保存したまま未印刷・印刷済みの枚数とそのうち Slack カードが送れた枚数。
     * 作廃と未印刷は母数（LIVE）の外なので別に数える。
     */
    @Select("SELECT "
            + "COUNT(*) FILTER (WHERE COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') "
            + "AND s.transaction_profile_choice LIKE '%\"FORCED_PRINT\"%') AS forced, "
            + "COUNT(*) FILTER (WHERE s.status = 'VOID') AS voided, "
            + "COUNT(*) FILTER (WHERE COALESCE(s.status,'SAVED') = 'SAVED') AS saved, "
            + "COUNT(*) FILTER (WHERE COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED')) AS printed, "
            + "COUNT(*) FILTER (WHERE COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND EXISTS ("
            // 版ごとのキー（印刷し直したら SLIP_CREATED:id:Pn・NotificationService#slipCardKey）も同じ伝票の通知として数える
            + "SELECT 1 FROM notification_deliveries d WHERE (d.event_key = 'SLIP_CREATED:' || s.id "
            + "OR d.event_key LIKE 'SLIP_CREATED:' || s.id || ':P%') "
            + "AND d.channel = 'SLACK' AND d.status = 'SENT')) AS notified "
            + "FROM slips s WHERE COALESCE(s.is_test, FALSE) = FALSE "
            + "AND s.transaction_date >= #{from} AND s.transaction_date < #{to}")
    Map<String, Object> attention(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to);

    /** まだ払っていない後日払い（日付を問わず今の残り・PayLaterMapper.findOpen と同じ条件）。 */
    @Select("SELECT COUNT(*) AS cnt, COALESCE(SUM(p.amount),0) AS amount FROM purchase_payables p "
            + "JOIN slips s ON s.id = p.slip_id WHERE " + PayLaterMapper.LIVE_PAY_LATER + "AND p.status = 'UNPAID'")
    Map<String, Object> payLaterOpen();

    /** 約定日を過ぎてまだ払っていない後日払い（PayLaterMapper.countOverdue と同じ「期限 &lt; 今日」）。 */
    @Select("SELECT COUNT(*) AS cnt, COALESCE(SUM(p.amount),0) AS amount FROM purchase_payables p "
            + "JOIN slips s ON s.id = p.slip_id WHERE " + PayLaterMapper.LIVE_PAY_LATER
            + "AND p.status = 'UNPAID' AND p.due_date < #{today}")
    Map<String, Object> payLaterOverdue(@Param("today") LocalDate today);

    /** その日の取引で作廃済みの伝票（取引日がその日・作廃した日ではない・テストを除く・番号順）。メールの要確認に番号・金額・理由で並べる。 */
    @Select("SELECT s.slip_no, s.total_amount, s.cancel_reason FROM slips s "
            + "WHERE COALESCE(s.is_test, FALSE) = FALSE AND s.status = 'VOID' "
            + "AND s.transaction_date >= #{from} AND s.transaction_date < #{to} ORDER BY s.slip_no LIMIT 20")
    List<Map<String, Object>> voidedSlips(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to);

    /** 販売の入金（その日付で記録した入金・取消済みを除く）。⚠️ payments に is_test 列が無いのでテスト伝票への入金も数える。 */
    @Select("SELECT COUNT(*) AS cnt, COALESCE(SUM(p.amount),0) AS amount FROM payments p "
            + "WHERE COALESCE(p.status,'ACTIVE') <> 'VOIDED' AND p.payment_date = #{date}")
    Map<String, Object> saleReceipts(@Param("date") LocalDate date);

    /** 伝票（作廃・未印刷・テストを除く）のあった日の数＝営業日の目安。 */
    @Select("SELECT COUNT(DISTINCT CAST(s.transaction_date AS DATE)) FROM slips s WHERE " + LIVE
            + "AND s.transaction_date >= #{from} AND s.transaction_date < #{to} AND COALESCE(s.printed_at, s.transaction_date) <= #{asOf}")
    Integer activeDays(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to, @Param("asOf") LocalDateTime asOf);

    /** その月の仕入目標（設定画面・無ければ null）。 */
    @Select("SELECT purchase_amount FROM business_monthly_targets WHERE target_month = #{month}")
    java.math.BigDecimal monthTarget(@Param("month") LocalDate month);

    /** 送信台帳にそのキーの行が何本あるか（チャネルを問わない・営業日報の補償用）。 */
    @Select("SELECT COUNT(*) FROM notification_deliveries WHERE event_key = #{eventKey}")
    int deliveryCount(@Param("eventKey") String eventKey);

    /**
     * 保存したまま印刷していない伝票（取引日が {@code before} より前・テストと作廃を除く）を区分ごとに数える。
     * ホームの「保存のまま 2 日以上」（首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv）。選んだ期間に依らない。
     */
    @Select("SELECT COALESCE(s.slip_type,'PURCHASE') AS slip_type, COUNT(*) AS cnt FROM slips s "
            + "WHERE COALESCE(s.is_test, FALSE) = FALSE AND COALESCE(s.status,'SAVED') = 'SAVED' "
            + "AND s.transaction_date < #{before} GROUP BY COALESCE(s.slip_type,'PURCHASE')")
    List<Map<String, Object>> staleSaved(@Param("before") LocalDateTime before);

    /** その日の日結（無ければ null）。 */
    @Select("SELECT difference, closed_by, closed_at FROM daily_cash_counts WHERE count_date = #{date}")
    Map<String, Object> closing(@Param("date") LocalDate date);
}
