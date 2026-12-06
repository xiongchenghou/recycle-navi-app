package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.RetentionVisitRow;
import com.scrapmetalrecycling.mapper.CustomerMergeMapper;
import com.scrapmetalrecycling.mapper.RetentionVisitMapper;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.RetentionService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 価格に敏感な客の引き留め（裁定 306〔仮番〕・V223〔仮番〕）。実 PostgreSQL。
 *
 * <p>新しい {@code @Select} は文字列の検査（MapperSqlScopeTest）では動くか分からないので、ここで実 DB に流す。
 * 札の付け直しで「外した記録を null に戻す」（MyBatis Plus の updateById は null を落とす）も実 DB で見る。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=retention-test-only-secret-do-not-use-1234567890",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
        "app.retention.alert-enabled=false",
})
@DisplayName("統合: 引き留め（札・候補・店頭価格の補録・来場の読み取り）（実 DB）")
class RetentionIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("retention").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired RetentionVisitMapper visitMapper;
    @Autowired RetentionService retention;
    @Autowired CustomerMergeMapper mergeMapper;
    @Autowired CustomerMergeService mergeService;

    private static int slipNo = 970_000;

    private long customer() {
        String tag = UUID.randomUUID().toString().substring(0, 8);
        return jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                + "VALUES ('横浜', ?, ?, now(), now()) RETURNING id", Long.class,
                String.valueOf(1000 + (int) (Math.random() * 8999)), "試験客" + tag);
    }

    private long product(String category, int unitPrice) {
        String code = "zz-ret-" + UUID.randomUUID();
        return jdbc.queryForObject("INSERT INTO products(name, unit_price, canonical_code, category) "
                + "VALUES (?, ?, ?, ?) RETURNING id", Long.class, "試験" + code.substring(7, 15), unitPrice, code, category);
    }

    private void slip(long customerId, LocalDateTime at, String type, String status, boolean test, String category, int amount) {
        slip(customerId, at, type, status, test, category, amount, "試験品目");
    }

    private String productName(long id) {
        return jdbc.queryForObject("SELECT name FROM products WHERE id = ?", String.class, id);
    }

    private void slip(long customerId, LocalDateTime at, String type, String status, boolean test, String category, int amount,
                      String productName) {
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,operator_name,"
                        + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version,is_test) "
                        + "VALUES (?,?,?,'試験客','試験担当',10,?,0,?,?,'CASH',0,?) RETURNING id",
                Long.class, slipNo++, Timestamp.valueOf(at), customerId, amount, type, status, test);
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_name,net_weight,unit_price,amount,category) "
                + "VALUES (?,1,?,10,100,?,?)", slip, productName, amount, category);
    }

    /** 新栄の官网価 1 行（比較の 6 つの門を通る形）と、その品名を自社品目へ結ぶ確認済みの対照 */
    private void official(long productId, LocalDate day, int price) {
        String name = "試験新栄品" + productId;
        jdbc.update("INSERT INTO competitor_product_mappings(competitor_code, competitor_product_name, our_product_id, confirmation_status) "
                + "VALUES ('SHINEI', ?, ?, 'CONFIRMED') ON CONFLICT DO NOTHING", name, productId);
        jdbc.update("INSERT INTO competitor_prices(competitor_code, product_name, price, price_date, prefecture, tax_basis, "
                + "price_form, source_updated_at, unit, normalized_price) VALUES ('SHINEI', ?, ?, ?, '神奈川県', 'INCLUSIVE', 'EXACT', ?, 'kg', ?)",
                name, price, day, day, price);
    }

    @Test
    @DisplayName("開単の提示（第②便）: 札の無い客は watched=false だけ・札の客は本人の品目と、今日の値が無ければ前の官网価で比べた差")
    void orderHint() {
        LocalDate today = JstBusinessDate.today();
        long p = product("銅類", 1000);
        long c = customer();
        slip(c, today.minusDays(10).atTime(10, 0), "PURCHASE", "PRINTED", false, "銅類", 20_000, productName(p));

        var none = retention.orderHint(c);
        assertThat(none.watched()).isFalse();
        assertThat(none.gaps()).isEmpty();
        assertThat(none.soldProducts()).isEmpty();

        retention.mark(c, "MANUAL", "新栄", List.of(p), null, "試験担当");
        official(p, today.minusDays(1), 1030);   // 今日の官网価はまだ無い（9:30 前の形）

        var hint = retention.orderHint(c);
        assertThat(hint.watched()).isTrue();
        assertThat(hint.focusProductIds()).containsExactly(p);
        assertThat(hint.soldProducts()).containsExactly(productName(p));
        var gap = hint.gaps().stream().filter(g -> g.productId() == p).findFirst().orElseThrow();
        assertThat(gap.competitorDay()).isEqualTo(today.minusDays(1));
        assertThat(gap.competitorSource()).isEqualTo("OFFICIAL");
        assertThat(gap.ourPrice()).isEqualByComparingTo("1000");
        assertThat(gap.gap()).isEqualByComparingTo("30");
        // 候補の判定・朝の知らせが読む「今日の差」は今日の値だけ（前日の値を持ち込まない）
        assertThat(retention.gapsToday()).noneMatch(g -> g.productId() == p);
        // 一覧・候補・朝の Slack が読む帳簿（overview）にも持ち込まない: 今日の差に出ず「今日の価格なし」に入る（PR #1820 A 審①）
        var ov = retention.overview();
        assertThat(ov.gaps()).noneMatch(g -> g.productId() == p);
        assertThat(ov.noPriceProducts()).contains(productName(p));

        // 外したら提示も消える
        retention.unmark(c, "試験担当");
        assertThat(retention.orderHint(c).watched()).isFalse();
    }

    @Test
    @DisplayName("来場の読み取り: 買取だけ・作廃と試験と販売を除く・1 日 1 行・重点品目の金額は分類スナップショットで")
    void visitsQueryScope() {
        long c = customer();
        LocalDateTime base = LocalDateTime.of(2025, 3, 3, 10, 0);
        slip(c, base, "PURCHASE", "PRINTED", false, "銅類", 5000);
        slip(c, base.plusHours(2), "PURCHASE", "SAVED", false, "鉄類", 800);         // 同じ日の 2 枚目
        slip(c, base.plusDays(1), "PURCHASE", "VOID", false, "銅類", 9999);         // 作廃
        slip(c, base.plusDays(2), "PURCHASE", "PRINTED", true, "銅類", 9999);       // 試験
        slip(c, base.plusDays(3), "SALE", "PRINTED", false, "銅類", 9999);          // 販売
        slip(c, base.plusDays(4), "PURCHASE", "PRINTED", false, "真鍮・砲金", 3000);
        slip(c, base.plusDays(5), "PURCHASE", "PRINTED", false, "鉄類", 700);

        List<RetentionVisitRow> rows = visitMapper.visitsBetween(
                LocalDateTime.of(2025, 3, 1, 0, 0), LocalDateTime.of(2025, 3, 31, 0, 0)).stream()
                .filter(r -> r.getCustomerId() == c).sorted(java.util.Comparator.comparing(RetentionVisitRow::getVisitDay)).toList();

        assertThat(rows).extracting(RetentionVisitRow::getVisitDay).containsExactly(
                LocalDate.of(2025, 3, 3), LocalDate.of(2025, 3, 7), LocalDate.of(2025, 3, 8));
        assertThat(rows).extracting(RetentionVisitRow::getKeyItem).containsExactly(true, true, false);
        assertThat(rows.get(0).getKeyAmount()).isEqualByComparingTo("5000");
        assertThat(rows.get(2).getKeyAmount()).isEqualByComparingTo("0");

        assertThat(visitMapper.firstVisitAfter(c, base.plusHours(3))).isEqualTo(LocalDate.of(2025, 3, 7));
    }

    @Test
    @DisplayName("札: 外して付け直すと『外した記録』が消える（null へ戻すのを黙って落とさない）")
    void markUnmarkRemark() {
        long c = customer();
        retention.mark(c, "MANUAL", "新栄", null, "銅だけ向こう", "試験担当");
        retention.unmark(c, "試験担当B");
        assertThat(jdbc.queryForObject("SELECT unmarked_by FROM retention_watch_customers WHERE customer_id = ?", String.class, c))
                .isEqualTo("試験担当B");
        var again = retention.mark(c, "MANUAL", null, null, null, "試験担当C");
        assertThat(again.getActive()).isTrue();
        assertThat(again.getUnmarkedAt()).isNull();
        assertThat(again.getUnmarkedBy()).isNull();
        assertThat(again.getCompetitorLabel()).isNull();
        assertThat(again.getMarkedBy()).isEqualTo("試験担当C");
        assertThat(retention.customerStatus(c).watched()).isTrue();
    }

    @Test
    @DisplayName("DB の CHECK: 外していない札に外した時刻が無いのは許さない・あとでには期日が要る")
    void constraints() {
        long c = customer();
        assertThatThrownBy(() -> jdbc.update("INSERT INTO retention_watch_customers(customer_id, active, origin, marked_at, updated_at) "
                + "VALUES (?, false, 'MANUAL', now(), now())", c)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO retention_candidate_reviews(customer_id, decision, decided_at) "
                + "VALUES (?, 'LATER', now())", c)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO competitor_quote_reports(competitor_code, product_id, price_per_kg, quoted_on, recorded_at) "
                + "VALUES ('SHINEI', ?, 0, CURRENT_DATE, now())", product("銅類", 1000))).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("端から端: 常連が本人の 2 倍来ておらず、その間に店頭価格で当社が安かった → 候補。「いいえ」で消える")
    void candidateEndToEnd() {
        LocalDate today = JstBusinessDate.today();
        long p = product("銅類", 1000);
        long c = customer();
        for (int back : new int[]{40, 33, 26, 19}) {
            slip(c, today.minusDays(back).atTime(10, 0), "PURCHASE", "PRINTED", false, "銅類", 20_000);
        }
        // 3 日前に客から「新栄は 1,050 円」と聞いた → 当社 1,000 円より 50 円安い
        retention.addQuote("SHINEI", p, BigDecimal.valueOf(1050), today.minusDays(3), c, "客から聞いた", "試験担当");

        var gap = retention.gapsToday().stream().filter(g -> g.productId() == p).findFirst().orElseThrow();
        assertThat(gap.gap()).isEqualByComparingTo("50");
        assertThat(gap.overThreshold()).isTrue();
        assertThat(gap.competitorSource()).isEqualTo("REPORTED");

        var row = retention.overview().absent().stream().filter(a -> a.customerId() == c).findFirst().orElseThrow();
        assertThat(row.candidate()).isTrue();
        assertThat(row.daysAbsent()).isEqualTo(19);
        assertThat(row.medianGapDays()).isEqualTo(7.0);

        assertThat(row.totalAmount()).isEqualByComparingTo("80000");
        assertThat(row.visits()).isEqualTo(4);
        assertThat(row.topProducts()).containsExactly("試験品目");
        assertThat(row.gapsSinceLast()).anyMatch(g -> g.productName().equals(gap.productName())
                && g.maxGap().compareTo(BigDecimal.valueOf(50)) == 0);

        var no = retention.review(c, "NO", null, "試験担当");
        var after = retention.overview().absent().stream().filter(a -> a.customerId() == c).findFirst().orElseThrow();
        assertThat(after.candidate()).isFalse();
        assertThat(after.watched()).isFalse();

        // 押し間違いの「取り消す」→ また候補に出る
        retention.undoReview(c, no.getId(), "試験担当");
        assertThat(candidateOf(c)).isTrue();

        // 「はい」→ 札が付く。取り消すと札ごと消え、また候補に出る（外した札として残すと二度と候補に出ない）
        var yes = retention.review(c, "YES", null, "試験担当");
        assertThat(retention.customerStatus(c).watched()).isTrue();
        assertThat(candidateOf(c)).isFalse();
        retention.undoReview(c, yes.getId(), "試験担当");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM retention_watch_customers WHERE customer_id = ?", Integer.class, c)).isZero();
        assertThat(candidateOf(c)).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM retention_candidate_reviews WHERE customer_id = ? AND undone_at IS NOT NULL",
                Integer.class, c)).isEqualTo(2);

        // 「あとで」は既定で明日（今日は出ない）
        var later = retention.review(c, "LATER", null, "試験担当");
        assertThat(later.getSnoozeUntil()).isEqualTo(today.plusDays(1));
        assertThat(candidateOf(c)).isFalse();
        // 取り消し済みをもう一度押しても何も起きない（二度押し）
        retention.undoReview(c, yes.getId(), "試験担当");
        // 最新でない答えは取り消せない（409）
        retention.review(c, "NO", null, "試験担当");
        assertThatThrownBy(() -> retention.undoReview(c, later.getId(), "試験担当"))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class)
                .hasMessageContaining("最新の答えだけ");
    }

    @Test
    @DisplayName("候補の差は本人が売る品目で見る（¥20 未満は数えない）・ふだんの間隔が 21 日を超える客は候補にしない")
    void candidateUsesOwnProductsAndMedianCap() {
        LocalDate today = JstBusinessDate.today();
        long mine = product("銅類", 1000);
        long other = product("真鍮類", 800);
        // 本人の品目は ¥10 だけ安い・本人の売らない品目は ¥60 安い → 候補にしない
        retention.addQuote("SHINEI", mine, BigDecimal.valueOf(1010), today.minusDays(2), null, null, "試験担当");
        retention.addQuote("SHINEI", other, BigDecimal.valueOf(860), today.minusDays(2), null, null, "試験担当");
        long c = customer();
        for (int back : new int[]{40, 33, 26, 19}) {
            slip(c, today.minusDays(back).atTime(10, 0), "PURCHASE", "PRINTED", false, "銅類", 20_000, productName(mine));
        }
        assertThat(candidateOf(c)).isFalse();

        // 本人の品目が ¥30 安くなった → 候補
        retention.addQuote("SHINEI", mine, BigDecimal.valueOf(1030), today.minusDays(1), null, null, "試験担当");
        assertThat(candidateOf(c)).isTrue();

        // ふだん 22 日おき（21 日超）の客は、同じ品目・同じ差でも候補にしない（間隔が長いと 2 倍の判定が遅すぎる）
        long slow = customer();
        for (int back : new int[]{89, 67, 45}) {
            slip(slow, today.minusDays(back).atTime(10, 0), "PURCHASE", "PRINTED", false, "銅類", 20_000, productName(mine));
        }
        var row = retention.overview().absent().stream().filter(a -> a.customerId() == slow).findFirst().orElseThrow();
        assertThat(row.medianGapDays()).isEqualTo(22.0);
        assertThat(row.candidate()).isFalse();
    }

    private boolean candidateOf(long c) {
        return retention.overview().absent().stream().filter(a -> a.customerId() == c).findFirst().orElseThrow().candidate();
    }

    @Test
    @DisplayName("札の中身を直しても、付けた人・時刻はそのまま。主に売る品目は重点品目だけ")
    void editKeepsMarker() {
        long c = customer();
        long p = product("銅類", 1000);
        long iron = product("鉄類", 50);
        retention.mark(c, "MANUAL", "新栄", List.of(p), null, "試験担当A");
        var edited = retention.mark(c, "MANUAL", "新栄、東部", null, "メモ", "試験担当B");
        assertThat(edited.getMarkedBy()).isEqualTo("試験担当A");
        assertThat(edited.getCompetitorLabel()).isEqualTo("新栄、東部");
        assertThat(edited.getFocusProductIds()).isNull();
        retention.mark(c, "MANUAL", null, List.of(p, p), null, "試験担当B");
        assertThat(retention.customerStatus(c).focusProductIds()).containsExactly(p);
        assertThatThrownBy(() -> retention.mark(c, "MANUAL", null, List.of(iron), null, "試験担当B"))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
    }

    @Test
    @DisplayName("一覧に入った日は何度記録しても 1 行・30 日以内に来たら「戻った」に出て、月の数に入る")
    void episodeAndReturn() {
        LocalDate today = JstBusinessDate.today();
        long c = customer();
        for (int back : new int[]{40, 33, 26, 19}) {
            slip(c, today.minusDays(back).atTime(10, 0), "PURCHASE", "PRINTED", false, "銅類", 10_000);
        }
        retention.recordEpisodes(retention.overview());
        retention.recordEpisodes(retention.overview());
        var ep = jdbc.queryForList("SELECT last_visit_before, overdue_since, flagged_on FROM retention_absence_episodes "
                + "WHERE customer_id = ?", c);
        assertThat(ep).hasSize(1);
        assertThat(ep.get(0).get("last_visit_before").toString()).isEqualTo(today.minusDays(19).toString());
        assertThat(ep.get(0).get("overdue_since").toString()).isEqualTo(today.minusDays(4).toString());   // 7×2+1 日目
        assertThat(ep.get(0).get("flagged_on").toString()).isEqualTo(today.toString());

        // まだ戻っていない → 結果待ち
        var before = retention.monthStats(YearMonth.from(today));
        assertThat(before.entered()).isGreaterThanOrEqualTo(1);
        assertThat(retention.overview().returned()).noneMatch(r -> r.customerId() == c);

        // 鉄だけでも来たら戻った（どの品目でも）
        slip(c, today.atTime(0, 1), "PURCHASE", "PRINTED", false, "鉄類", 500);
        var o = retention.overview();
        assertThat(o.absent()).noneMatch(a -> a.customerId() == c);
        var back = o.returned().stream().filter(r -> r.customerId() == c).findFirst().orElseThrow();
        assertThat(back.returnedOn()).isEqualTo(today);
        assertThat(back.flaggedOn()).isEqualTo(today);
        var after = retention.monthStats(YearMonth.from(today));
        assertThat(after.returned()).isEqualTo(before.returned() + 1);
        assertThat(after.pending()).isEqualTo(before.pending() - 1);
        assertThat(after.entered()).isEqualTo(before.entered());
    }

    @Test
    @DisplayName("顧客統合: 一覧に入った記録は統合先へ運ぶ。同じ日の行が統合先に在ればそちらを残す")
    void mergeRepointsEpisodes() {
        long src = customer();
        long dst = customer();
        String ins = "INSERT INTO retention_absence_episodes (customer_id, last_visit_before, overdue_since, flagged_on, flagged_at) "
                + "VALUES (?, ?::date, ?::date, ?::date, now())";
        jdbc.update(ins, src, "2026-10-01", "2026-10-16", "2026-10-16");
        jdbc.update(ins, src, "2026-10-20", "2026-11-04", "2026-11-04");
        jdbc.update(ins, dst, "2026-10-20", "2026-11-05", "2026-11-05");
        assertThat(mergeMapper.repointRetentionAbsenceEpisodes(src, dst)).isEqualTo(1);
        assertThat(jdbc.queryForList("SELECT overdue_since::text FROM retention_absence_episodes WHERE customer_id = ? "
                + "ORDER BY last_visit_before", String.class, dst)).containsExactly("2026-10-16", "2026-11-05");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM retention_absence_episodes WHERE customer_id = ?", Integer.class, src))
                .isEqualTo(1);
    }

    @Test
    @DisplayName("「はい」の後に札の中身を誰かが直していたら、取り消しても札を消さない（409）")
    void undoYesKeepsEditedWatch() {
        long c = customer();
        var yes = retention.review(c, "YES", null, "試験担当A");
        retention.mark(c, "MANUAL", "新栄", null, "後から書いたメモ", "試験担当B");
        assertThatThrownBy(() -> retention.undoReview(c, yes.getId(), "試験担当A"))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class)
                .hasMessageContaining("札はあとから直されています");
        var st = retention.customerStatus(c);
        assertThat(st.watched()).isTrue();
        assertThat(st.note()).isEqualTo("後から書いたメモ");
    }

    @Test
    @DisplayName("統合元に残った札・記録は数えない（統合先と 2 人に数えない）")
    void mergedLeftoversAreNotCounted() {
        LocalDate today = JstBusinessDate.today();
        YearMonth ym = YearMonth.from(today);
        var before = retention.monthStats(ym);
        int watchedBefore = retention.overview().watchedCount();
        long src = customer();
        long dst = customer();
        String ins = "INSERT INTO retention_absence_episodes (customer_id, last_visit_before, overdue_since, flagged_on, flagged_at) "
                + "VALUES (?, ?, ?, ?, now())";
        for (long c : new long[]{src, dst}) {
            jdbc.update(ins, c, today.minusDays(20), today.minusDays(5), today);
            retention.mark(c, "MANUAL", null, null, null, "試験担当");
        }
        // 統合: 同じ日の記録と札は統合先に在るので運ばれず、統合元に残る
        mergeMapper.repointRetentionAbsenceEpisodes(src, dst);
        mergeMapper.repointRetentionWatchCustomers(src, dst);
        jdbc.update("UPDATE customers SET merged_into_customer_id = ?, merged_at = now() WHERE id = ?", dst, src);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM retention_absence_episodes WHERE customer_id = ?", Integer.class, src))
                .isEqualTo(1);

        var after = retention.monthStats(ym);
        assertThat(after.entered()).isEqualTo(before.entered() + 1);
        assertThat(after.watchedNow()).isEqualTo(before.watchedNow() + 1);
        assertThat(after.enteredWatched()).isEqualTo(before.enteredWatched() + 1);
        assertThat(retention.overview().watchedCount()).isEqualTo(watchedBefore + 1);
    }

    @Test
    @DisplayName("その客から聞いた店頭価格に、その日の当社価格と差が付く")
    void customerQuotes() {
        LocalDate today = JstBusinessDate.today();
        long p = product("真鍮類", 800);
        long c = customer();
        retention.addQuote("SHINEI", p, BigDecimal.valueOf(830), today, c, null, "試験担当");
        var q = retention.addQuote("東部", p, BigDecimal.valueOf(820), today, c, null, "試験担当");
        retention.voidQuote(q.getId(), "試験担当");
        var rows = retention.quotesOf(c);
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).ourPrice()).isEqualByComparingTo("800");
        assertThat(rows.get(0).gap()).isEqualByComparingTo("30");
    }

    @Test
    @DisplayName("補録を取り消すと価格差から消える")
    void voidedQuoteIsIgnored() {
        LocalDate today = JstBusinessDate.today();
        long p = product("砲金類", 900);
        var q = retention.addQuote(null, p, BigDecimal.valueOf(990), today, null, null, "試験担当");
        assertThat(q.getCompetitorCode()).isEqualTo("SHINEI");
        assertThat(retention.gapsToday()).anyMatch(g -> g.productId() == p);
        retention.voidQuote(q.getId(), "試験担当");
        assertThat(retention.gapsToday()).noneMatch(g -> g.productId() == p);
    }

    @Test
    @DisplayName("拉回は一覧に入った日から 30 日目まで: 31 日目に来ても「戻った」に入れない（大王 11-21 卡答）")
    void returnWindowIs30Days() {
        LocalDate today = JstBusinessDate.today();
        long day30 = customer();
        long day31 = customer();
        String ins = "INSERT INTO retention_absence_episodes (customer_id, last_visit_before, overdue_since, flagged_on, flagged_at) "
                + "VALUES (?, ?, ?, ?, now())";
        jdbc.update(ins, day30, today.minusDays(60), today.minusDays(30), today.minusDays(30));
        jdbc.update(ins, day31, today.minusDays(61), today.minusDays(31), today.minusDays(31));
        for (long c : new long[]{day30, day31}) slip(c, today.atTime(0, 1), "PURCHASE", "PRINTED", false, "鉄類", 500);

        var returned = retention.overview().returned();
        assertThat(returned).anyMatch(r -> r.customerId() == day30);
        assertThat(returned).noneMatch(r -> r.customerId() == day31);
    }

    @Test
    @DisplayName("顧客統合: 札と候補への答えは統合先へ運ぶ。統合先に札が在れば統合先の札を残す（実 DB）")
    void mergeRepointsWatchAndReviews() {
        long src = customer();
        long dst = customer();
        retention.mark(src, "MANUAL", "新栄", null, "統合元のメモ", "試験担当");
        retention.review(src, "NO", null, "試験担当");
        assertThat(mergeMapper.repointRetentionWatchCustomers(src, dst)).isEqualTo(1);
        assertThat(mergeMapper.repointRetentionCandidateReviews(src, dst)).isEqualTo(1);
        assertThat(retention.customerStatus(dst).note()).isEqualTo("統合元のメモ");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM retention_candidate_reviews WHERE customer_id = ?",
                Integer.class, dst)).isEqualTo(1);

        // 統合先にもう札が在る → 統合元の札は運ばない（1 客 1 行）
        long src2 = customer();
        retention.mark(src2, "MANUAL", "他店", null, "統合元2のメモ", "試験担当");
        assertThat(mergeMapper.repointRetentionWatchCustomers(src2, dst)).isZero();
        assertThat(retention.customerStatus(dst).note()).isEqualTo("統合元のメモ");
    }

    @Test
    @DisplayName("顧客統合（画面と同じ CustomerMergeService 経由）: 札と候補への答えが統合先へ移る")
    void mergeServiceCarriesWatchAndReviews() {
        long src = customer();
        long dst = customer();
        retention.mark(src, "MANUAL", "新栄", null, "統合元のメモ（サービス経由）", "試験担当");
        retention.review(src, "LATER", null, "試験担当");

        var result = mergeService.merge(dst, src, "試験: 同一人物", "試験担当");

        assertThat(result.getMovedCounts()).containsEntry("retention_watch_customers", 1)
                .containsEntry("retention_candidate_reviews", 1);
        assertThat(retention.customerStatus(dst).note()).isEqualTo("統合元のメモ（サービス経由）");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM retention_watch_customers WHERE customer_id = ?",
                Integer.class, src)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM retention_candidate_reviews WHERE customer_id = ?",
                Integer.class, dst)).isEqualTo(1);
    }

    @Test
    @DisplayName("統合済みの客: 札・答えは書けない／一覧（来ていない常連）に出さない")
    void mergedCustomerIsBlockedAndHidden() {
        LocalDate today = JstBusinessDate.today();
        long c = customer();
        long dst = customer();
        for (int back : new int[]{40, 33, 26, 19}) {
            slip(c, today.minusDays(back).atTime(10, 0), "PURCHASE", "PRINTED", false, "銅類", 10_000);
        }
        retention.mark(c, "MANUAL", null, null, null, "試験担当");
        assertThat(retention.overview().absent()).anyMatch(a -> a.customerId() == c);   // 統合前は出る

        jdbc.update("UPDATE customers SET merged_into_customer_id = ?, merged_at = now() WHERE id = ?", dst, c);
        assertThat(retention.overview().absent()).noneMatch(a -> a.customerId() == c);
        assertThatThrownBy(() -> retention.mark(c, "MANUAL", null, null, null, "試験担当"))
                .hasMessageContaining("統合済み");
        assertThatThrownBy(() -> retention.review(c, "NO", null, "試験担当"))
                .hasMessageContaining("統合済み");
    }

    @Test
    @DisplayName("手で付けた札の客に「はい」: 比べている店・品目・メモを消さず、取り消しても札は残る")
    void yesOnManualWatchKeepsContents() {
        long c = customer();
        long p = product("銅類", 1200);
        retention.mark(c, "MANUAL", "新栄", List.of(p), "手で付けたメモ", "試験担当A");
        jdbc.update("UPDATE retention_watch_customers SET marked_at = marked_at - interval '1 hour', "
                + "updated_at = updated_at - interval '1 hour' WHERE customer_id = ?", c);
        var yes = retention.review(c, "YES", null, "試験担当B");
        var st = retention.customerStatus(c);
        assertThat(st.competitorLabel()).isEqualTo("新栄");
        assertThat(st.focusProductIds()).containsExactly(p);
        assertThat(st.note()).isEqualTo("手で付けたメモ");

        retention.undoReview(c, yes.getId(), "試験担当B");
        assertThat(retention.customerStatus(c).watched()).isTrue();
        assertThat(jdbc.queryForObject("SELECT undone_at IS NOT NULL FROM retention_candidate_reviews WHERE id = ?",
                Boolean.class, yes.getId())).isTrue();
    }
}
