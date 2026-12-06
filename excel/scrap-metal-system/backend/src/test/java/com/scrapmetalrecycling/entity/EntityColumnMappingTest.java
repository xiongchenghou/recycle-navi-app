package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 実体のフィールドが、実在する列に対応しているかを機械検査する。
 *
 * <h2>なぜ要るのか（2026-08-02 の本番事故）</h2>
 * <p>{@code DailyCashCount.yen10000} は列 {@code yen_10000} を指すつもりだったが、
 * MyBatis-Plus の camel→snake 変換は「小文字の次に大文字」でしか {@code _} を挿れないため
 * {@code yen10000} という実在しない列名になっていた。読取りは独自 SQL の
 * {@code @Select} だったので気づかれず、書込み（BaseMapper の自動生成 INSERT/UPDATE）だけが
 * 落ちる形になり、<b>精算確定は本番で一度も成功していなかった</b>
 * （daily_cash_counts は 0 行、前日繰越は常に 0、税理士報告の検査9 は毎日全件 WARNING）。</p>
 *
 * <p>単体テストはマッパをモックするので SQL を組み立てず、この種の不一致を一切検出できない。
 * ここでは実体の宣言と {@code schema.sql}（＝マイグレーションのミラー）を突き合わせる。
 * 危ないのは<b>数字・連続大文字を含むフィールド名</b>なので、そこを重点的に見る。</p>
 */
@DisplayName("実体フィールド ↔ DB列 の対応（自動導出の落とし穴を機械検査）")
class EntityColumnMappingTest {

    private static final Path ENTITY_DIR =
            Paths.get("src/main/java/com/scrapmetalrecycling/entity");

    /** MyBatis-Plus の既定変換（map-underscore-to-camel-case の逆）。数字の前には _ を入れない */
    static String toColumn(String field) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < field.length(); i++) {
            char c = field.charAt(i);
            if (Character.isUpperCase(c)) {
                if (i > 0) sb.append('_');
                sb.append(Character.toLowerCase(c));
            } else {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private String schemaSql() throws IOException {
        try (InputStream in = getClass().getResourceAsStream("/schema.sql")) {
            assertThat(in).as("schema.sql が読めること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8).toLowerCase(Locale.ROOT);
        }
    }

    /** schema.sql に出てくる列名らしき識別子をすべて集める（CREATE TABLE の本体 + ADD COLUMN） */
    private Set<String> declaredColumns(String schema) {
        Set<String> cols = new LinkedHashSet<>();
        Matcher add = Pattern.compile("add column(?: if not exists)?\\s+([a-z0-9_]+)").matcher(schema);
        while (add.find()) cols.add(add.group(1));
        Matcher create = Pattern.compile("create table(?: if not exists)?\\s+[a-z0-9_]+\\s*\\(([^;]*?)\\)\\s*;",
                Pattern.DOTALL).matcher(schema);
        while (create.find()) {
            for (String line : create.group(1).split("\n")) {
                String t = line.trim();
                if (t.isEmpty() || t.startsWith("--")) continue;
                Matcher m = Pattern.compile("^([a-z0-9_]+)\\s").matcher(t);
                if (m.find()) cols.add(m.group(1));
            }
        }
        return cols;
    }

    private List<Class<?>> entityClasses() throws IOException {
        List<Class<?>> out = new ArrayList<>();
        try (Stream<Path> files = Files.list(ENTITY_DIR)) {
            for (Path p : files.filter(f -> f.toString().endsWith(".java")).toList()) {
                String name = p.getFileName().toString().replace(".java", "");
                try {
                    Class<?> c = Class.forName("com.scrapmetalrecycling.entity." + name);
                    if (c.isAnnotationPresent(TableName.class)) out.add(c);
                } catch (ClassNotFoundException ignored) {
                    // 実体でないファイル（enum 等）は無視
                }
            }
        }
        return out;
    }

    /** その実体で「永続化される」フィールドだけを返す */
    private List<Field> persistedFields(Class<?> c) {
        List<Field> out = new ArrayList<>();
        for (Field f : c.getDeclaredFields()) {
            if (Modifier.isStatic(f.getModifiers()) || f.isSynthetic()) continue;
            TableField tf = f.getAnnotation(TableField.class);
            if (tf != null && !tf.exist()) continue;   // DB列ではない（Service層で詰めるだけ）
            out.add(f);
        }
        return out;
    }

    /** その実体の、実際に使われる列名 */
    private String columnOf(Field f) {
        TableField tf = f.getAnnotation(TableField.class);
        if (tf != null && !tf.value().isEmpty()) return tf.value().toLowerCase(Locale.ROOT);
        TableId ti = f.getAnnotation(TableId.class);
        if (ti != null && !ti.value().isEmpty()) return ti.value().toLowerCase(Locale.ROOT);
        return toColumn(f.getName());
    }

    @Test
    @DisplayName("導出規則そのもの: 数字の前にはアンダースコアが入らない（事故の原理）")
    void derivationDoesNotSplitBeforeDigits() {
        assertThat(toColumn("yen10000"))
                .as("これが yen_10000 になると思い込んだのが事故の原因")
                .isEqualTo("yen10000");
        assertThat(toColumn("countedTotal")).isEqualTo("counted_total");
        assertThat(toColumn("slipNo")).isEqualTo("slip_no");
    }

    @Test
    @DisplayName("DailyCashCount の金種9列は @TableField で yen_XXXX を明示し、yen2000 を持たない")
    void dailyCashCountDenominationsAreExplicit() {
        for (String f : new String[]{"yen10000", "yen5000", "yen1000", "yen500",
                "yen100", "yen50", "yen10", "yen5", "yen1"}) {
            Field field;
            try {
                field = DailyCashCount.class.getDeclaredField(f);
            } catch (NoSuchFieldException e) {
                throw new AssertionError("フィールドが見つかりません: " + f, e);
            }
            TableField tf = field.getAnnotation(TableField.class);
            assertThat(tf)
                    .as("%s は @TableField 無しだと存在しない列 %s を指し、"
                            + "精算確定が 500 で落ちる（本番で実際に起きた）", f, toColumn(f))
                    .isNotNull();
            assertThat(tf.value()).isEqualTo("yen_" + f.substring(3));
        }
        assertThatThrownBy(() -> DailyCashCount.class.getDeclaredField("yen2000"))
                .isInstanceOf(NoSuchFieldException.class);
    }

    @Test
    @DisplayName("全実体: 自動導出に頼っているフィールドの列が schema.sql に実在する")
    void everyEntityFieldMapsToADeclaredColumn() throws IOException {
        String schema = schemaSql();
        Set<String> declared = declaredColumns(schema);
        assertThat(declared).as("schema.sql から列名を拾えていること").hasSizeGreaterThan(100);

        List<String> missing = new ArrayList<>();
        for (Class<?> c : entityClasses()) {
            for (Field f : persistedFields(c)) {
                String col = columnOf(f);
                if (!declared.contains(col)) {
                    missing.add(c.getSimpleName() + "." + f.getName() + " → 列 '" + col + "' が schema.sql に無い");
                }
            }
        }

        assertThat(missing)
                .as("列が実在しないフィールドは、読取り（独自SQL）では気づけず"
                        + "書込み（BaseMapper 自動生成）だけが 500 で落ちる。"
                        + "対応: 列名が違うなら @TableField(\"実際の列名\")、"
                        + "DB列でないなら @TableField(exist = false)")
                .isEmpty();
    }
}
