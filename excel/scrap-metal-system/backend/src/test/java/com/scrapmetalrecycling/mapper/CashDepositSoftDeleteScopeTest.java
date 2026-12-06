package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V167: 補充（cash_deposits）を消す＝隠すだけ。<b>この表を読む SQL は全部 deleted_at IS NULL で絞る</b> ——
 * 1 本でも抜けると、消した補充が日結・税理士の経費帳・統計へ黙って戻る（例外も出ずテストも緑のまま）。
 * 新しい @Select を足して絞り忘れたら、ここが赤くなる。
 */
@DisplayName("V167: cash_deposits を読む SQL は全部 deleted_at IS NULL で絞る")
class CashDepositSoftDeleteScopeTest {

    /** 絞らないと決めたもの（理由は CashDepositMapper の javadoc） */
    private static final Set<String> UNFILTERED = Set.of(
            "findByIdempotencyKey",   // 同じキーの再送が、消した後に別の行を作らない
            "findDeletedById",        // 消した行を戻す
            "findDeletedIdsByDate",   // 「取り消した」一覧の「戻せる」
            "findByDateWithDeleted"); // 今日の変更（足した＋消した＋戻した で合わせる）

    @Test
    @DisplayName("CashDepositMapper の @Select は例外の 4 本を除いて全部 LIVE（deleted_at IS NULL）を含む")
    void everyDepositSelectFiltersDeletedRows() {
        List<String> missing = new ArrayList<>();
        int checked = 0;
        for (Method m : CashDepositMapper.class.getDeclaredMethods()) {
            Select sel = m.getAnnotation(Select.class);
            if (sel == null) continue;
            String sql = String.join(" ", sel.value());
            if (UNFILTERED.contains(m.getName())) {
                assertThat(sql).as(m.getName() + " は消した行も見る（LIVE で絞らない）").doesNotContain(CashDepositMapper.LIVE);
                continue;
            }
            checked++;
            if (!sql.contains(CashDepositMapper.LIVE)) missing.add(m.getName());
        }
        assertThat(checked).as("母数（絞るべき @Select の本数）").isGreaterThanOrEqualTo(14);
        assertThat(missing).as("deleted_at IS NULL の無い @Select").isEmpty();
        assertThat(CashDepositMapper.LIVE).isEqualTo("deleted_at IS NULL");
    }

    @Test
    @DisplayName("他の Mapper の SQL も cash_deposits を読むなら絞る（表の鍵だけの LOCK は除く）")
    void otherMappersReadingDepositsFilterToo() throws IOException {
        Path dir = Path.of("src/main/java/com/scrapmetalrecycling/mapper");
        List<String> offenders = new ArrayList<>();
        int files = 0;
        try (Stream<Path> s = Files.list(dir)) {
            for (Path p : (Iterable<Path>) s::iterator) {
                if (!p.toString().endsWith(".java") || p.endsWith("CashDepositMapper.java")) continue;
                files++;
                String src = Files.readString(p);
                Matcher m = Pattern.compile("@Select\\((.*?)\\)\\s*\\n\\s*\\S", Pattern.DOTALL).matcher(src);
                while (m.find()) {
                    String sql = m.group(1);
                    if (!sql.contains("cash_deposits")) continue;
                    if (sql.contains("LOCK TABLE")) continue;
                    if (!sql.contains("deleted_at IS NULL")) offenders.add(p.getFileName() + ": " + sql.strip());
                }
            }
        }
        assertThat(files).as("母数（読めた Mapper の数）").isGreaterThan(50);
        assertThat(offenders).isEmpty();
    }

    @Test
    @DisplayName("業務の経路は BaseMapper の selectById／deleteById を cash_deposits に使わない（絞れない・物理削除になる）")
    void servicesDoNotUseUnfilteredBaseMapperCalls() throws IOException {
        Path dir = Path.of("src/main/java/com/scrapmetalrecycling");
        List<String> offenders = new ArrayList<>();
        Pattern bad = Pattern.compile("(?i)depositMapper\\.(selectById|deleteById|selectList|selectOne|selectCount|updateById)\\(");
        int files = 0;
        try (Stream<Path> s = Files.walk(dir)) {
            for (Path p : (Iterable<Path>) s::iterator) {
                if (!p.toString().endsWith(".java")) continue;
                files++;
                String src = Files.readString(p);
                Matcher m = bad.matcher(src);
                while (m.find()) offenders.add(p.getFileName() + ": " + m.group());
            }
        }
        assertThat(files).as("母数").isGreaterThan(300);
        assertThat(offenders).isEmpty();
    }
}
