package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeResultDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.util.CounterSurname;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 同じ車号の「姓だけの老档案」と「全名の新档案」を同一人として合併する（Q-20261008-14・大王 2026-10-08）。
 *
 * <p>規則（Q 定）: 対象＝同じ車号（非空・0 でも仮でもない）で、<b>全名の档案がちょうど 1 つ</b>＋名前がその姓（語の境界・
 * {@link CounterSurname#expandsAtWordBoundary}）の「姓だけ」の档案。双方 未統合・非テスト・個人・生年月日が矛盾しない。
 * 同じ車号・同じ姓に別々の全名が 2 つ以上ある（家族かもしれない）ものは自動では合わせず、別に出す。</p>
 *
 * <p>残す側は<b>老档案</b>（番号・履歴そのまま。姓だけが複数あるときは伝票の多い方・同数なら番号の小さい方）。
 * 新档案は {@link CustomerMergeService#merge} で老档案へ入れる（理由必須・customer_merges／former_identities の痕跡つき）。
 * そのあと老档案の名前・かな・車牌詳細を最新（全名の档案）へ上書きし、その他は老档案が空のときだけ新档案から補う。
 * 老档案の旧い名前（姓だけ）も旧名として残し、「星」でも探せるままにする。</p>
 *
 * <p>実行は<b>必ず先に計画を数え直し</b>、承認された組が現在の計画と一致するものだけを実行する。実行前にバックアップ表を作る。
 * 本番での実行は 1.0 が大王の承認済み一覧で行う（このクラスは何もしない・呼ばれて初めて動く）。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class SamePlateSurnameMergeService {

    public static final String REASON = "同一人（車号＋姓）合併 Q-14";
    /** 日本語（かな・漢字）を 1 字も含まない名前は人の名前とは限らない（会社名・屋号のローマ字等）。自動では合わせない */
    private static final Pattern HAS_JAPANESE = Pattern.compile("[\\u3040-\\u30ff\\u3400-\\u9fff]");
    private static final Pattern HAS_SPACE = Pattern.compile("[\\s\\u3000]");
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMddHHmmssSSS");

    private final JdbcTemplate jdbc;
    private final CustomerMapper customerMapper;
    private final CustomerFormerIdentityMapper formerIdentityMapper;
    private final CustomerMergeService mergeService;
    private final PlatformTransactionManager transactionManager;

    public record Profile(long id, String name, String nameKana, String plateNo, String plateRegion, String plateClass,
                          String plateKana, LocalDate birthDate, int liveSlips, int archivedTransactions,
                          LocalDateTime createdAt) {}

    /** 合併後の姿（名前・かなは全名の档案、車牌詳細は詳細を持つ最新の档案） */
    public record FinalState(String name, String nameKana, String plateRegion, String plateClass, String plateKana) {}

    /**
     * 自動合併の 1 組。<b>target＝残す档案＝組の中で番号がいちばん小さい（最も老い）档案</b>（大王 2026-10-09 問答卡:
     * Excel 時代からの老档案の番号を残す。「姓だけ」か「全名」か・取引の多さでは決めない）。
     * sources＝target へ入れる残り全部（伝票はすべて target の名下へ）。full＝全名の档案（名前・かなの出どころ）。
     */
    public record Group(String plateNo, Profile target, List<Profile> sources, Profile full, FinalState finalState) {
        public List<Long> sourceIds() { return sources.stream().map(Profile::id).toList(); }
        public int slipsExpected() { return target.liveSlips() + sources.stream().mapToInt(Profile::liveSlips).sum(); }
    }

    /** 自動では合わせない組。reason は人が読む説明 */
    public record Skipped(String plateNo, String reason, List<Profile> members) {}

    public record Plan(List<Group> groups, List<Skipped> skipped, int scannedProfiles, int scannedPlates) {}

    // ───────────────────────── 計画（読み取りだけ） ─────────────────────────

    public Plan plan() {
        List<Profile> all = loadCandidates();
        Map<String, List<Profile>> byPlate = new LinkedHashMap<>();
        for (Profile p : all) byPlate.computeIfAbsent(p.plateNo(), k -> new ArrayList<>()).add(p);

        List<Group> groups = new ArrayList<>();
        List<Skipped> skipped = new ArrayList<>();
        for (Map.Entry<String, List<Profile>> entry : byPlate.entrySet()) {
            List<Profile> fulls = new ArrayList<>();
            List<Profile> olds = new ArrayList<>();
            for (Profile p : entry.getValue()) (isFullName(p.name()) ? fulls : olds).add(p);
            if (fulls.isEmpty() || olds.isEmpty()) continue;

            // 姓だけの档案ごとに、それを姓とする全名の档案を数える
            Map<Long, List<Profile>> oldsOfFull = new LinkedHashMap<>();
            for (Profile old : olds) {
                List<Profile> matching = fulls.stream()
                        .filter(f -> CounterSurname.expandsAtWordBoundary(old.name(), f.name())).toList();
                if (matching.isEmpty()) continue;
                if (distinctFullNames(matching) > 1) {
                    skipped.add(new Skipped(entry.getKey(), "同じ車号・同じ姓に別々の全名が " + distinctFullNames(matching)
                            + " つある（家族かもしれない）", concat(old, matching)));
                    continue;
                }
                if (matching.size() > 1) {
                    skipped.add(new Skipped(entry.getKey(), "同じ全名の档案が " + matching.size() + " 件ある（先に統合が必要）",
                            concat(old, matching)));
                    continue;
                }
                Profile full = matching.get(0);
                if (!HAS_JAPANESE.matcher(old.name()).find() || !HAS_JAPANESE.matcher(full.name()).find()) {
                    skipped.add(new Skipped(entry.getKey(), "日本語を含まない名前（会社名・屋号の可能性）", concat(old, matching)));
                    continue;
                }
                if (contradicts(old.birthDate(), full.birthDate())) {
                    skipped.add(new Skipped(entry.getKey(), "生年月日が矛盾する", concat(old, matching)));
                    continue;
                }
                oldsOfFull.computeIfAbsent(full.id(), k -> new ArrayList<>()).add(old);
            }
            for (Map.Entry<Long, List<Profile>> g : oldsOfFull.entrySet()) {
                Profile full = fulls.stream().filter(f -> f.id() == g.getKey()).findFirst().orElseThrow();
                List<Profile> group = new ArrayList<>(g.getValue());
                // 老档案どうしの生年月日も矛盾してはいけない
                if (anyContradiction(group)) {
                    skipped.add(new Skipped(entry.getKey(), "姓だけの档案どうしで生年月日が矛盾する", concat(full, group)));
                    continue;
                }
                List<Profile> members = new ArrayList<>(group);
                members.add(full);
                members.sort(Comparator.comparingLong(Profile::id));   // 組内で番号がいちばん小さい（最も老い）档案を残す
                Profile target = members.get(0);
                List<Profile> sources = members.subList(1, members.size());
                groups.add(new Group(entry.getKey(), target, sources, full, finalStateOf(members, full)));
            }
        }
        return new Plan(groups, skipped, all.size(), byPlate.size());
    }

    /** 名前・かな＝全名の档案。車牌詳細＝詳細（地名・分類・かなのどれか）を持つ最も新しい档案の 3 項目（空の档案で空に上書きしない） */
    static FinalState finalStateOf(List<Profile> members, Profile full) {
        Profile latest = members.stream()
                .filter(p -> notBlank(p.plateRegion()) || notBlank(p.plateClass()) || notBlank(p.plateKana()))
                .max(Comparator.comparing((Profile p) -> p.createdAt() == null ? LocalDateTime.MIN : p.createdAt())
                        .thenComparingLong(Profile::id))
                .orElse(null);
        return new FinalState(full.name(), full.nameKana(),
                latest == null ? null : latest.plateRegion(), latest == null ? null : latest.plateClass(),
                latest == null ? null : latest.plateKana());
    }

    private static List<Profile> concat(Profile first, List<Profile> rest) {
        List<Profile> out = new ArrayList<>();
        out.add(first);
        out.addAll(rest);
        return out;
    }

    private static boolean isFullName(String name) {
        return name != null && HAS_SPACE.matcher(name.strip()).find();
    }

    private static int distinctFullNames(List<Profile> profiles) {
        Set<String> keys = new LinkedHashSet<>();
        profiles.forEach(p -> keys.add(JapaneseNameNormalizer.identityKey(p.name())));
        return keys.size();
    }

    private static boolean contradicts(LocalDate a, LocalDate b) {
        return a != null && b != null && !a.equals(b);
    }

    private static boolean anyContradiction(List<Profile> profiles) {
        for (int i = 0; i < profiles.size(); i++)
            for (int j = i + 1; j < profiles.size(); j++)
                if (contradicts(profiles.get(i).birthDate(), profiles.get(j).birthDate())) return true;
        return false;
    }

    private List<Profile> loadCandidates() {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT c.id, c.name, c.name_kana, c.plate_no, COALESCE(c.plate_region, c.region) AS plate_region, c.plate_class, "
                        + "c.plate_kana, c.birth_date, c.created_at, c.customer_kind, c.invoice_registration, "
                        + "COALESCE(c.archived_transactions, 0) AS archived, "
                        + "(SELECT count(*) FROM slips s WHERE s.customer_id = c.id AND COALESCE(s.status, 'SAVED') <> 'VOID') AS live "
                        + "FROM customers c WHERE c.merged_into_customer_id IS NULL AND COALESCE(c.is_test, false) = false "
                        + "AND COALESCE(c.plate_is_placeholder, false) = false "
                        + "AND NULLIF(btrim(c.plate_no), '') IS NOT NULL AND btrim(c.plate_no) <> '0' "
                        + "AND NULLIF(btrim(c.name), '') IS NOT NULL "
                        + "AND c.plate_no IN (SELECT plate_no FROM customers WHERE merged_into_customer_id IS NULL "
                        + "  AND COALESCE(is_test, false) = false GROUP BY plate_no HAVING count(*) > 1) "
                        + "ORDER BY c.plate_no, c.id");
        List<Profile> out = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            String name = ((String) r.get("name")).strip();
            if (CustomerCategoryResolver.isCorporate((String) r.get("customer_kind"), name, (String) r.get("invoice_registration"))) continue;
            java.sql.Date bd = (java.sql.Date) r.get("birth_date");
            java.sql.Timestamp created = (java.sql.Timestamp) r.get("created_at");
            out.add(new Profile(((Number) r.get("id")).longValue(), name, (String) r.get("name_kana"),
                    ((String) r.get("plate_no")).strip(), (String) r.get("plate_region"), (String) r.get("plate_class"),
                    (String) r.get("plate_kana"), bd == null ? null : bd.toLocalDate(),
                    ((Number) r.get("live")).intValue(), ((Number) r.get("archived")).intValue(),
                    created == null ? null : created.toLocalDateTime()));
        }
        return out;
    }

    // ───────────────────────── 実行 ─────────────────────────

    /** 実行後の回読（DB を読み直した事実）。slipsAfter が slipsExpected と違えば人が見る */
    public record Readback(String name, String nameKana, String plateRegion, String plateClass, String plateKana,
                           int slipsAfter, int slipsExpected, List<Long> sourcesMerged, List<Long> sourcesNotMerged) {}

    public record GroupResult(long targetId, List<Long> sourceIds, boolean merged, String note, Readback readback) {}

    public record ExecuteResult(String backupSuffix, List<GroupResult> results) {}

    /**
     * 承認された組（残す老档案の番号）だけを実行する。実行の直前に計画を数え直し、承認された番号が
     * 今も自動合併の組であるものだけを通す（食い違えば何もしない）。
     */
    public ExecuteResult execute(List<Long> approvedTargetIds, String operatorName) {
        if (approvedTargetIds == null || approvedTargetIds.isEmpty()) throw new IllegalArgumentException("承認された組がありません");
        Plan current = plan();
        Map<Long, Group> byTarget = new LinkedHashMap<>();
        current.groups().forEach(g -> byTarget.put(g.target().id(), g));
        List<Group> selected = new ArrayList<>();
        List<GroupResult> results = new ArrayList<>();
        for (Long id : approvedTargetIds) {
            Group g = byTarget.get(id);
            if (g == null) results.add(new GroupResult(id, List.of(), false, "現在の計画に無い（数え直しで条件を満たさない）— 実行しない", null));
            else selected.add(g);
        }
        String suffix = STAMP.format(LocalDateTime.now());
        if (!selected.isEmpty()) backup(selected, suffix);
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        for (Group g : selected) {
            try {
                tx.executeWithoutResult(status -> mergeOne(g, operatorName));
                results.add(new GroupResult(g.target().id(), g.sourceIds(), true, "合併した", readback(g)));
            } catch (RuntimeException e) {
                log.error("Q-14 合併に失敗 target={}", g.target().id(), e);
                results.add(new GroupResult(g.target().id(), g.sourceIds(), false, "失敗（この組は元のまま）: " + shortMessage(e.getMessage()), null));
            }
        }
        return new ExecuteResult(suffix, results);
    }

    /** 実行前の控え: 関係する顧客行と、移される伝票の客番号。戻すときの材料（生産では 1.0 が確認する） */
    private void backup(List<Group> groups, String suffix) {
        List<Long> ids = new ArrayList<>();
        groups.forEach(g -> { ids.add(g.target().id()); ids.addAll(g.sourceIds()); });
        String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        jdbc.update("CREATE TABLE customers_q14_backup_" + suffix + " AS SELECT * FROM customers WHERE id IN (" + marks + ")", ids.toArray());
        List<Long> sources = new ArrayList<>();
        groups.forEach(g -> sources.addAll(g.sourceIds()));
        String sMarks = String.join(",", java.util.Collections.nCopies(sources.size(), "?"));
        jdbc.update("CREATE TABLE slips_q14_backup_" + suffix + " AS SELECT id AS slip_id, customer_id FROM slips WHERE customer_id IN ("
                + sMarks + ")", sources.toArray());
        // 建てた控えを数え直す。元の行数と合わなければ、合併を 1 組も始めずに全部止める（控え表は調査用に残す）
        verifyBackupCount("customers_q14_backup_" + suffix, "SELECT count(*) FROM customers WHERE id IN (" + marks + ")", ids.toArray());
        verifyBackupCount("slips_q14_backup_" + suffix, "SELECT count(*) FROM slips WHERE customer_id IN (" + sMarks + ")", sources.toArray());
    }

    private void verifyBackupCount(String backupTable, String sourceCountSql, Object[] args) {
        Long expected = jdbc.queryForObject(sourceCountSql, Long.class, args);
        Long actual = jdbc.queryForObject("SELECT count(*) FROM " + backupTable, Long.class);
        if (expected == null || !expected.equals(actual)) {
            throw new IllegalStateException("実行前の控え表の行数が元と合わない（" + backupTable + " 控え " + actual + " / 元 " + expected
                    + "）。合併は 1 組も実行していない");
        }
    }

    void mergeOne(Group g, String operatorName) {
        long targetId = g.target().id();
        Customer oldTarget = customerMapper.selectById(targetId);
        Customer full = customerMapper.selectById(g.full().id());
        if (full == null || oldTarget == null) throw new IllegalStateException("档案が見つからない");
        String oldName = oldTarget.getName();
        FinalState fin = g.finalState();
        for (Long sourceId : g.sourceIds()) {
            MergeResultDTO result = mergeService.merge(targetId, sourceId, REASON, operatorName);
            log.info("Q-14 merge target={} source={} mergeId={}", targetId, sourceId, result.getMergeId());
        }
        // 残す档案の旧い名前も旧名に残す（名前が変わるとき。「星」でも探せる）
        if (!java.util.Objects.equals(oldName, fin.name())) {
            formerIdentityMapper.insert(CustomerFormerIdentity.builder()
                    .customerId(targetId).formerName(oldName).sourceCustomerId(targetId).createdAt(LocalDateTime.now()).build());
        }
        // 統合済みになった行の名前・車牌が、残す档案へ上書きする値とまったく同じになると、一意索引
        // uk_customer_plate_full（車牌の各項＋車号＋名前）に当たる。同名の退役行だけ車号を空にして索引から外す。
        // 退避: 実行前の控え表・customer_merges の統合元スナップショット・customer_former_identities に元の車号と名前が残る。
        for (Long sourceId : g.sourceIds()) {
            jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ? AND merged_into_customer_id = ? AND name = ?",
                    sourceId, targetId, fin.name());
        }
        overwriteWithLatest(targetId, full, fin);
    }

    /** DB 例外は SQL まで丸ごと入っているので、人が読む 1 行（最初の ERROR: の行・200 字まで）にする */
    static String shortMessage(String message) {
        if (message == null) return "";
        int i = message.indexOf("ERROR:");
        String text = (i >= 0 ? message.substring(i) : message).strip();
        int nl = text.indexOf('\n');
        if (nl > 0) text = text.substring(0, nl);
        return text.length() > 200 ? text.substring(0, 200) + "…" : text;
    }

    private Readback readback(Group g) {
        long targetId = g.target().id();
        Map<String, Object> row = jdbc.queryForMap("SELECT name, name_kana, plate_region, plate_class, plate_kana FROM customers WHERE id = ?", targetId);
        int slips = jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ? AND COALESCE(status, 'SAVED') <> 'VOID'", Integer.class, targetId);
        List<Long> merged = new ArrayList<>(), notMerged = new ArrayList<>();
        for (Long id : g.sourceIds()) {
            Long into = jdbc.queryForObject("SELECT merged_into_customer_id FROM customers WHERE id = ?", Long.class, id);
            (into != null && into == targetId ? merged : notMerged).add(id);
        }
        return new Readback((String) row.get("name"), (String) row.get("name_kana"), (String) row.get("plate_region"),
                (String) row.get("plate_class"), (String) row.get("plate_kana"), slips, g.slipsExpected(), merged, notMerged);
    }

    /** 名前・かな・車牌詳細は最新（FinalState）へ上書き。それ以外は残す档案が空のときだけ全名の档案から補う */
    private void overwriteWithLatest(long targetId, Customer full, FinalState fin) {
        Customer target = customerMapper.selectById(targetId);
        UpdateWrapper<Customer> w = new UpdateWrapper<Customer>().eq("id", targetId)
                .set("name", fin.name())
                .set("pinyin", com.scrapmetalrecycling.util.PinyinUtil.toPinyin(fin.name()))
                .set("pinyin_initial", com.scrapmetalrecycling.util.PinyinUtil.toPinyinInitial(fin.name()))
                .set("updated_at", LocalDateTime.now());
        if (notBlank(fin.nameKana())) w.set("name_kana", fin.nameKana());
        if (notBlank(fin.plateRegion())) { w.set("plate_region", fin.plateRegion()); w.set("region", fin.plateRegion()); }
        if (notBlank(fin.plateClass())) w.set("plate_class", fin.plateClass());
        if (notBlank(fin.plateKana())) w.set("plate_kana", fin.plateKana());
        if (!notBlank(target.getAddress()) && notBlank(full.getAddress())) w.set("address", full.getAddress());
        if (!notBlank(target.getPhone()) && notBlank(full.getPhone())) w.set("phone", full.getPhone());
        if (!notBlank(target.getPostalCode()) && notBlank(full.getPostalCode())) w.set("postal_code", full.getPostalCode());
        if (!notBlank(target.getOccupation()) && notBlank(full.getOccupation())) w.set("occupation", full.getOccupation());
        if (target.getBirthDate() == null && full.getBirthDate() != null) w.set("birth_date", full.getBirthDate());
        if (!notBlank(target.getInvoiceRegistration()) && notBlank(full.getInvoiceRegistration())) {
            w.set("invoice_registration", full.getInvoiceRegistration());
            w.set("invoice_registration_status", full.getInvoiceRegistrationStatus());
            w.set("invoice_registration_verified_at", full.getInvoiceRegistrationVerifiedAt());
            w.set("invoice_registration_verification_source", full.getInvoiceRegistrationVerificationSource());
        }
        customerMapper.update(null, w);
    }

    private static boolean notBlank(String s) { return s != null && !s.isBlank(); }
}
