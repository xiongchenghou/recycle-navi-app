package com.scrapmetalrecycling.demo;

import com.scrapmetalrecycling.config.DemoMode;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 「デモをリセット」（演示套件）。<b>DEMO_MODE のときだけ</b>動く。
 *
 * <p>種まきの直後に、各表の最大 id を {@code demo_seed_watermarks} へ残す（{@link #recordWatermarks()}）。
 * リセットはそれより<b>後に増えた行だけ</b>を消す —— 実演で作った伝票・読み取った証明書（画像は
 * {@code customer_id_documents.image_bytes} にあるので行と一緒に消える）・新しく作ったお客様・その子の行。
 * 種まきの伝票・お客様（id が境目以下）はそのまま残る。</p>
 *
 * <p><b>表を手で並べない。</b> 実演で行が増える表は機能が増えるたびに増える。手書きの一覧は
 * 必ず取りこぼし、取りこぼした表に「消えたはずの伝票の行」が残る。だから public の全表を数え、
 * 外部キーの向きで子から消す。残す表（操作員・端末・設定）は {@link #KEEP} の名前の形で決める ——
 * 端末の登録やログインがリセットで消えると、続けて実演できなくなる。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class DemoResetService {

    static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /**
     * 残す表。名前の形で決める（操作員・端末・代理・設定・移行の履歴・この境目そのもの）。
     * 班次 {@code counter_shifts} と共有作業の主体 {@code sw_principals} は、残す端末の表
     * （counter_devices・field_terminals・sw_device_bindings）が外部キーで指すので一緒に残す ——
     * 消すと実演で受付を 1 回した後のリセットが外部キー違反で丸ごと巻き戻る（Codex 査読 P1）。
     * 「残す表 → 消す表」の外部キーが新しく生えたら {@code DemoResetPostgresIntegrationTest} が赤くなる。
     * 郵便番号表 {@code postal_addresses} は起動時に {@code PostalAddressImporter} が<b>空のときだけ</b>取り込む参照表。
     * 種まきと同じ ApplicationReady で順不同に走るので、種まきが先だと境目が「空」で記録され、リセットで
     * 12 万行が全部消えていた（2026-12-20 演示機の验收で発見）。実演で増えない参照表なので残す。
     */
    static final Pattern KEEP = Pattern.compile(
            "^(flyway_schema_history|demo_seed_watermarks|auth_token_epoch|pin_policy|emergency_.*|operator.*|postal_addresses"
                    + "|counter_shifts|sw_principals"
                    + "|.*device.*|.*agent.*|.*terminal.*|.*settings.*|.*_config)$");

    /** 種まきの時点で行が無く、id が数でない表に置く印。リセットでは全行を消す */
    static final long WAS_EMPTY = -1L;

    private final JdbcTemplate jdbc;

    /** 確認の画面に出す 3 つの数 */
    public record Preview(long slips, long idDocuments, long customers) {}

    /** 種まきの直後に呼ぶ。消す側の全表の「ここまでが種」を残す */
    public void recordWatermarks() {
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("DELETE FROM demo_seed_watermarks");
        Set<String> numericId = numericIdTables();
        for (String t : resettableTables()) {
            long mark;
            if (numericId.contains(t)) {
                Long max = jdbc.queryForObject("SELECT COALESCE(MAX(id), 0) FROM " + q(t), Long.class);
                mark = max == null ? 0 : max;
            } else {
                Long n = jdbc.queryForObject("SELECT COUNT(*) FROM " + q(t), Long.class);
                if (n != null && n > 0) continue;   // 種に行がある非数値 id の表は触らない
                mark = WAS_EMPTY;
            }
            jdbc.update("INSERT INTO demo_seed_watermarks (table_name, max_id, seeded_at) VALUES (?, ?, ?)", t, mark, now);
        }
    }

    /** 押す前に見せる数。境目が無い（種をまいていない）なら 0 */
    public Preview preview() {
        requireDemo();
        return new Preview(after("slips"), after("customer_id_documents"), after("customers"));
    }

    /** 種まきの状態へ戻す。消した行の数（表ごと）を返す */
    @Transactional
    public Map<String, Integer> reset() {
        requireDemo();
        Map<String, Long> marks = marks();
        if (marks.isEmpty()) throw new IllegalStateException("種まきの記録が無いのでリセットできません");
        Map<String, Integer> deleted = new LinkedHashMap<>();
        Set<String> numericId = numericIdTables();
        for (String t : childrenFirst(marks.keySet())) {
            long mark = marks.get(t);
            boolean triggersOff = setUserTriggers(t, false);
            try {
                int n = mark == WAS_EMPTY || !numericId.contains(t)
                        ? jdbc.update("DELETE FROM " + q(t))
                        : jdbc.update("DELETE FROM " + q(t) + " WHERE id > ?", mark);
                if (n > 0) deleted.put(t, n);
            } finally {
                if (triggersOff) setUserTriggers(t, true);
            }
        }
        log.warn("[DEMO_MODE] デモをリセット: {}", deleted);
        return deleted;
    }

    private long after(String table) {
        Long mark = marks().get(table);
        if (mark == null) return 0;
        Long n = jdbc.queryForObject("SELECT COUNT(*) FROM " + q(table) + " WHERE id > ?", Long.class, mark);
        return n == null ? 0 : n;
    }

    private Map<String, Long> marks() {
        Map<String, Long> out = new HashMap<>();
        jdbc.query("SELECT table_name, max_id FROM demo_seed_watermarks",
                rs -> { out.put(rs.getString(1), rs.getLong(2)); });
        // 種まきの後に移行で生まれた表は境目に無い → 触らない（消してよいかが分からない）
        out.keySet().retainAll(new HashSet<>(resettableTables()));
        return out;
    }

    private static void requireDemo() {
        if (!DemoMode.isOn()) throw new IllegalStateException("デモ環境ではないのでリセットできません");
    }

    public List<String> resettableTables() {
        List<String> out = new ArrayList<>();
        for (String t : jdbc.queryForList("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
                String.class)) {
            if (!KEEP.matcher(t).matches()) out.add(t);
        }
        return out;
    }

    private Set<String> numericIdTables() {
        return new HashSet<>(jdbc.queryForList(
                "SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'id'"
                        + " AND data_type IN ('bigint', 'integer', 'smallint')", String.class));
    }

    /** 外部キーで指している側（子）を先に。輪になっている分は最後にまとめる */
    List<String> childrenFirst(Set<String> tables) {
        Map<String, Set<String>> parentsOf = new HashMap<>();
        jdbc.query("SELECT c.conrelid::regclass::text, c.confrelid::regclass::text FROM pg_constraint c"
                        + " WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace",
                rs -> {
                    String child = unq(rs.getString(1)), parent = unq(rs.getString(2));
                    if (!child.equals(parent)) parentsOf.computeIfAbsent(child, k -> new HashSet<>()).add(parent);
                });
        // 子 → 親の順: 「まだ消していない子」が居ない表から消す
        List<String> order = new ArrayList<>();
        Set<String> left = new HashSet<>(tables);
        while (!left.isEmpty()) {
            List<String> ready = new ArrayList<>();
            for (String t : left) {
                boolean hasChildLeft = false;
                for (String other : left) {
                    if (!other.equals(t) && parentsOf.getOrDefault(other, Set.of()).contains(t)) { hasChildLeft = true; break; }
                }
                if (!hasChildLeft) ready.add(t);
            }
            if (ready.isEmpty()) ready.addAll(left);
            ready.sort(String::compareTo);
            order.addAll(ready);
            left.removeAll(ready);
        }
        return order;
    }

    /**
     * 追記専用の表は利用者の触発器が DELETE を拒む。デモの戻しの間だけ外す。
     * 失敗すると取引全体が使えなくなるので、試さずに先に調べる（触発器が在り・表の持ち主のときだけ）。
     */
    private boolean setUserTriggers(String table, boolean enable) {
        if (!enable) {
            Boolean can = jdbc.queryForObject(
                    "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass(?) AND NOT tgisinternal)"
                            + " AND EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = ?"
                            + " AND tableowner = current_user)", Boolean.class, "public." + q(table), table);
            if (!Boolean.TRUE.equals(can)) return false;
        }
        jdbc.execute("ALTER TABLE " + q(table) + (enable ? " ENABLE" : " DISABLE") + " TRIGGER USER");
        return true;
    }

    private static String unq(String s) {
        return s.startsWith("\"") ? s.substring(1, s.length() - 1) : s;
    }

    private static String q(String table) {
        return "\"" + table.replace("\"", "\"\"") + "\"";
    }
}
