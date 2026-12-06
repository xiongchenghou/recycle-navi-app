package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.lang.reflect.Field;
import java.nio.file.*;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 実体の時刻型と、列の時刻型が噛み合っているかを機械で見る。
 *
 * <h3>なぜ要るのか（2026-08-22 に実際に踏んだ）</h3>
 * <p>V51 で {@code operators.pin_set_at} を {@code TIMESTAMPTZ} で作ったが、実体 {@code Operator}
 * の型は {@code LocalDateTime} だった。PostgreSQL の JDBC はこの組み合わせを
 * <b>「Cannot convert the column of type TIMESTAMPTZ to requested type java.time.LocalDateTime」</b>
 * で拒否する。結果、{@code operators} を読む<b>すべての API が 500</b> になった。</p>
 *
 * <p>🔴 <b>単体テストでは絶対に出ない。</b> このリポジトリの Service テストは Mapper を
 * Mockito で丸ごと差し替えるので、実際の型変換は一度も起きない。コンパイルも通る。
 * ブラウザで画面を触って初めて出た。だから機械で見る場所をここに作る。</p>
 *
 * <h3>この表の口径は 1 つではない</h3>
 * <ul>
 *   <li>{@code operators} 系（古い表）= {@code TIMESTAMP} ↔ {@code LocalDateTime}</li>
 *   <li>{@code operator_capabilities} 系（V44 以降の新しい表）= {@code TIMESTAMPTZ} ↔ {@code OffsetDateTime}</li>
 * </ul>
 * <p>どちらが正しいという話ではなく、<b>列と実体が揃っていること</b>だけを要求する。</p>
 */
@DisplayName("時刻列の型と実体の型が噛み合っているか")
class TemporalColumnTypeGuardTest {

    private static final Path ENTITY_DIR =
            Paths.get("src/main/java/com/scrapmetalrecycling/entity");
    private static final Path SCHEMA = Paths.get("src/main/resources/schema.sql");

    /** 表名 → (列名 → 型文字列) */
    private static Map<String, Map<String, String>> parseSchema() {
        String sql;
        try {
            sql = Files.readString(SCHEMA);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        Map<String, Map<String, String>> out = new HashMap<>();

        // ① CREATE TABLE [IF NOT EXISTS] <name> ( ... );
        Matcher ct = Pattern.compile(
                "CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(\\w+)\\s*\\((.*?)\\n\\s*\\);",
                Pattern.CASE_INSENSITIVE | Pattern.DOTALL).matcher(sql);
        while (ct.find()) {
            String table = ct.group(1).toLowerCase();
            Map<String, String> cols = out.computeIfAbsent(table, k -> new HashMap<>());
            for (String rawLine : ct.group(2).split("\n")) {
                String line = rawLine.trim();
                Matcher col = Pattern.compile("^(\\w+)\\s+(.+?)[,]?$").matcher(line);
                if (!col.matches()) continue;
                String name = col.group(1).toLowerCase();
                if (Set.of("primary", "unique", "constraint", "check", "foreign").contains(name)) continue;
                cols.put(name, col.group(2).toUpperCase());
            }
        }

        // ② ALTER TABLE <name> ADD COLUMN [IF NOT EXISTS] <col> <type> ...;
        Matcher at = Pattern.compile(
                "ALTER\\s+TABLE\\s+(\\w+)\\s+ADD\\s+COLUMN\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(\\w+)\\s+([^;]+);",
                Pattern.CASE_INSENSITIVE).matcher(sql);
        while (at.find()) {
            out.computeIfAbsent(at.group(1).toLowerCase(), k -> new HashMap<>())
               .put(at.group(2).toLowerCase(), at.group(3).toUpperCase());
        }
        return out;
    }

    private static String snake(String camel) {
        return camel.replaceAll("([a-z0-9])([A-Z])", "$1_$2").toLowerCase();
    }

    private record Checked(String where, String columnType, boolean wantsZone) {}

    private static List<Checked> collect() {
        Map<String, Map<String, String>> schema = parseSchema();
        List<Checked> found = new ArrayList<>();
        try (Stream<Path> files = Files.list(ENTITY_DIR)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".java")).toList()) {
                String src;
                try { src = Files.readString(f); } catch (IOException e) { continue; }
                Matcher tn = Pattern.compile("@TableName\\(\"(\\w+)\"\\)").matcher(src);
                if (!tn.find()) continue;
                String table = tn.group(1).toLowerCase();
                Map<String, String> cols = schema.get(table);
                if (cols == null) continue;   // schema.sql に無い表は対象外（判定材料が無い）

                Class<?> clazz;
                try {
                    clazz = Class.forName("com.scrapmetalrecycling.entity."
                            + f.getFileName().toString().replace(".java", ""));
                } catch (ClassNotFoundException e) { continue; }

                for (Field fld : clazz.getDeclaredFields()) {
                    boolean local = fld.getType() == LocalDateTime.class;
                    boolean offset = fld.getType() == OffsetDateTime.class;
                    if (!local && !offset) continue;
                    String type = cols.get(snake(fld.getName()));
                    if (type == null) continue;   // 列が引けないものは数えない
                    found.add(new Checked(table + "." + snake(fld.getName()) + " (" + clazz.getSimpleName()
                            + "." + fld.getName() + ")", type, offset));
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return found;
    }

    private static boolean hasZone(String type) {
        String t = type.toUpperCase();
        return t.contains("TIMESTAMPTZ") || t.contains("WITH TIME ZONE");
    }

    @Test
    @DisplayName("⚠️ 突き合わせが1件も成立しないなら、この守衛は恒真なので落とす")
    void guardIsNotVacuous() {
        List<Checked> all = collect();
        // 突き合わせできた件数が少なすぎるときは、解析が壊れたと見なす
        assertThat(all)
                .as("実体の時刻フィールドと schema.sql の列を1件も突き合わせられていない。"
                        + "解析が壊れていれば、以下の本体テストは何も検査していないことになる")
                .hasSizeGreaterThan(20);
    }

    @Test
    @DisplayName("🔴 LocalDateTime の列に TIMESTAMPTZ を使わない（JDBC が変換を拒否して 500 になる）")
    void localDateTimeColumnsMustNotBeTimestamptz() {
        List<String> wrong = collect().stream()
                .filter(c -> !c.wantsZone() && hasZone(c.columnType()))
                .map(c -> c.where() + " は LocalDateTime なのに列が " + c.columnType())
                .toList();

        assertThat(wrong)
                .as("PostgreSQL の JDBC は TIMESTAMPTZ → LocalDateTime を拒否する。"
                        + "実体を OffsetDateTime にするか、列を TIMESTAMP にすること")
                .isEmpty();
    }

    @Test
    @DisplayName("🔴 OffsetDateTime の列は TIMESTAMPTZ であること（時区が落ちる）")
    void offsetDateTimeColumnsMustBeTimestamptz() {
        List<String> wrong = collect().stream()
                .filter(c -> c.wantsZone() && !hasZone(c.columnType()))
                .map(c -> c.where() + " は OffsetDateTime なのに列が " + c.columnType())
                .toList();

        assertThat(wrong).isEmpty();
    }
}
