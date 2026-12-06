package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.PinyinUtil;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 重複客户工作台（大王 2026-10-10「合，往死合」・合併は取り消せないと承知）。ADMIN 専用。
 *
 * <p>三種類の重複を一つの作業台に並べ、<b>プレビュー → 勾選 → 実行 → 回読</b>で合併する。
 * 合併そのものは {@link CustomerMergeService#merge}（理由必須・customer_merges に統合元の全行を残す・不可撤回）を呼ぶだけで、
 * ここでは合併ロジックを持たない。</p>
 * <ul>
 *   <li>G1 同車号＋姓だけ: {@link SamePlateSurnameMergeService#plan()} の組をそのまま使う（高信度）</li>
 *   <li>G2 同証件: 同じ種類・同じ番号の証件（高信度）／同じ生年月日＋同じ氏名の証件（要人工）</li>
 *   <li>G3 同登録番号: 名前も同じなら高信度、違えば要人工</li>
 * </ul>
 *
 * <p>残す档案（target）の既定は<b>組内で番号がいちばん小さい（最も老い）档案</b>（大王 Q-14 の裁定。G2・G3 にも同じ規則）。
 * 操作員が組の中の別の档案へ換えるのは明示の選択。</p>
 *
 * <p>実行の守り: ①承認は {@code groupKey}（成員と各档案の主要項目のハッシュ）つき。サーバーが数え直し、
 * プレビュー後に変わった組は<b>黙って実行せず</b>跳ばして報告する ②実行前に関係表の id→客 の控え表を建て、行数を元と照合し、
 * 合わなければ 1 組も実行しない ③組ごとに独立した事務（失敗した組は元のまま）④事務の中で行ロックを取り直し、groupKey を再照合する
 * ⑤実行後に DB を読み直して偏差を報告 ⑥1 回に最大 {@value #MAX_GROUPS_PER_BATCH} 組・同時に 1 回だけ。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class DuplicateCustomerWorkbenchService {

    public static final String REASON = "重複客户工作台 統合";
    public static final int MAX_GROUPS_PER_BATCH = 50;
    /** 組を実行する事務の先頭で取る advisory lock の鍵（複数台構成でも同じ組を同時に動かさない） */
    private static final String LOCK_NAME = "duplicate_customer_workbench";
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMddHHmmssSSS");
    /** 勾選で「相手の値を使う」ことができる項目（キー＝API の項目名） */
    public static final Set<String> PICKABLE_FIELDS = Set.of(
            "name", "nameKana", "phone", "address", "occupation", "birthDate", "invoiceRegistration", "plateDetail");
    /** この桁数に満たない証件番号は同一証件の根拠にしない（ゴミ値・短い連番を拾わない） */
    private static final int MIN_DOC_NO_LENGTH = 6;
    /** 成員がこれより多い組は偏りがある（連結しすぎ）。人工確認に回す */
    private static final int MAX_AUTO_MEMBERS = 6;

    private final JdbcTemplate jdbc;
    private final CustomerMapper customerMapper;
    private final CustomerFormerIdentityMapper formerIdentityMapper;
    private final CustomerMergeService mergeService;
    private final SamePlateSurnameMergeService samePlateService;
    private final PlatformTransactionManager transactionManager;

    private final AtomicBoolean running = new AtomicBoolean(false);

    public enum Kind { PLATE_SURNAME, SAME_DOCUMENT, SAME_INVOICE, SAME_NAME_PLATE }

    public enum Confidence { HIGH, MANUAL }

    public record Member(long id, String name, String nameKana, String plateNo, String plateRegion, String plateClass,
                         String plateKana, String phone, String address, String invoiceRegistration, String customerKind,
                         LocalDate birthDate, int liveSlips, LocalDate lastTransactionDate, int idDocuments, int contacts,
                         LocalDateTime createdAt, String defaultPaymentMethod, Integer closingDay, Integer paymentDay,
                         java.math.BigDecimal prepaidBalance, int openPayables) {}

    /**
     * 重複の 1 組。defaultTargetId＝番号がいちばん小さい档案。
     * documentsStayingBehind＝合併しても統合元に残る証件写しの数（同じ面を target が既に持つ分。消えない・合併後も統合元に在る）
     */
    public record Group(String groupKey, Kind kind, Confidence confidence, String reason, long defaultTargetId,
                        List<Member> members, int documentsStayingBehind, String unifiedName) {}

    /** 自動では合わせない（家族かもしれない・生年月日が矛盾する等）。画面は読み取り専用で出し、勾選はさせない */
    public record ReadOnlyGroup(Kind kind, String reason, List<Member> members) {}

    public record Plan(List<Group> groups, List<ReadOnlyGroup> readOnly, int scannedCustomers) {}

    /** picks＝項目名 → 値の出どころの統合元の客番号（勾選した項目だけ。未指定は「残す档案の値を保つ・空なら補う」） */
    public record Approval(String groupKey, Long targetId, Map<String, Long> picks) {}

    public record Readback(String name, int activeMembers, int slipsAfter, int slipsExpected, List<Long> sourcesNotMerged,
                           int documentsOnTarget, int documentsLeftOnSources, int formerIdentities, boolean ok) {}

    /** 成功／要確認（合併したが回読の数字が合わない）／見送り（実行しなかった）／失敗（事務ごと元のまま） */
    public enum Outcome { MERGED, NEEDS_REVIEW, SKIPPED, FAILED }

    public record GroupResult(String groupKey, Kind kind, long targetId, List<Long> sourceIds, boolean merged, String note,
                              Readback readback, Outcome outcome) {}

    public record ExecuteResult(Long batchId, String backupSuffix, int requested, int merged, int skipped, int failed,
                                List<GroupResult> results) {}

    /** 計画の内部表現（G1 の元の組を持つ） */
    private record Internal(Group view, SamePlateSurnameMergeService.Group g1) {}

    private static class DriftException extends RuntimeException {
        DriftException(String message) { super(message); }
    }

    // ───────────────────────── 計画（読み取りだけ） ─────────────────────────

    public Plan plan() {
        Computed computed = computePlan();
        List<Internal> all = computed.groups();
        List<Group> groups = all.stream().map(Internal::view)
                .sorted(Comparator.comparing((Group g) -> g.confidence() == Confidence.HIGH ? 0 : 1)
                        .thenComparing(g -> g.kind().ordinal())
                        .thenComparingLong(Group::defaultTargetId))
                .toList();
        Integer scanned = jdbc.queryForObject(
                "SELECT count(*) FROM customers WHERE merged_into_customer_id IS NULL AND COALESCE(is_test, false) = false", Integer.class);
        return new Plan(groups, computed.readOnly(), scanned == null ? 0 : scanned);
    }

    private record Computed(List<Internal> groups, List<ReadOnlyGroup> readOnly) {}

    private List<Internal> planInternal() { return computePlan().groups(); }

    private Computed computePlan() {
        // 1) 三種類の「成員の集合」を集める
        record Raw(Kind kind, List<Long> ids, boolean highEvidence, String reason, SamePlateSurnameMergeService.Group g1) {}
        List<Raw> raws = new ArrayList<>();

        SamePlateSurnameMergeService.Plan g1Plan = samePlateService.plan();
        for (SamePlateSurnameMergeService.Group g : g1Plan.groups()) {
            List<Long> ids = new ArrayList<>();
            ids.add(g.target().id());
            ids.addAll(g.sourceIds());
            raws.add(new Raw(Kind.PLATE_SURNAME, ids.stream().sorted().toList(), true,
                    "同じ車号 " + g.plateNo() + "：姓だけの顧客とフルネームの顧客", g));
        }
        for (Comp c : documentComponents()) {
            raws.add(new Raw(Kind.SAME_DOCUMENT, c.ids(), c.high(), c.high() ? "同じ種類・同じ番号の証明書" : "同じ生年月日＋同じ氏名の証明書", null));
        }
        for (List<Long> ids : invoiceGroups()) {
            raws.add(new Raw(Kind.SAME_INVOICE, ids, false, "同じ登録番号（T…）", null));
        }
        for (NamePlateGroup ng : sameNamePlateGroups()) {
            raws.add(new Raw(Kind.SAME_NAME_PLATE, ng.ids(), ng.sameKey(), "同じ車号・名前の書き方だけ違う（空白／全半角／旧字体）", null));
        }

        // 2) 成員の現在値を一括で読む（フィンガープリント・表示・信度の判定に使う）
        Set<Long> need = new TreeSet<>();
        raws.forEach(r -> need.addAll(r.ids()));
        g1Plan.skipped().forEach(sk -> sk.members().forEach(m -> need.add(m.id())));
        Map<Long, Row> rows = loadRows(need);
        Set<Long> nameKindIds = new TreeSet<>();
        raws.stream().filter(r -> r.kind() == Kind.SAME_NAME_PLATE).forEach(r -> nameKindIds.addAll(r.ids()));
        Map<Long, String> docNames = latestDocumentNames(nameKindIds);

        List<Internal> out = new ArrayList<>();
        for (Raw r : raws) {
            List<Row> members = r.ids().stream().map(rows::get).filter(Objects::nonNull).toList();
            if (members.size() != r.ids().size() || members.size() < 2) continue;   // 読めない成員がいる組は出さない
            Confidence confidence = Confidence.HIGH;
            String reason = r.reason();
            if (r.kind() == Kind.SAME_INVOICE) {
                Set<String> keys = new LinkedHashSet<>();
                members.forEach(m -> keys.add(JapaneseNameNormalizer.identityKey(m.view().name())));
                if (keys.size() > 1) { confidence = Confidence.MANUAL; reason += "（名前が違う：総店・支店や誤入力の可能性）"; }
            } else if (r.kind() == Kind.SAME_DOCUMENT && !r.highEvidence()) {
                confidence = Confidence.MANUAL;
            } else if (r.kind() == Kind.SAME_NAME_PLATE && !r.highEvidence()) {
                confidence = Confidence.MANUAL;   // 名前が別档の前置き（姓だけ・名が途中まで）。語の境目が分からないので人が確かめる
            }
            if (confidence == Confidence.HIGH && mixedCorporateAndPersonal(members)) {
                confidence = Confidence.MANUAL; reason += "（法人と個人が混在）";
            }
            if (confidence == Confidence.HIGH && birthDatesContradict(members)) {
                confidence = Confidence.MANUAL; reason += "（生年月日が食い違う）";
            }
            if (confidence == Confidence.HIGH && members.size() > MAX_AUTO_MEMBERS) {
                confidence = Confidence.MANUAL; reason += "（成員が " + members.size() + " 件と多い）";
            }
            String key = groupKey(r.kind(), members);
            long defaultTarget = members.stream().mapToLong(m -> m.view().id()).min().orElseThrow();
            List<Member> memberViews = members.stream().map(Row::view).toList();
            String unified = null;
            if (r.kind() == Kind.SAME_NAME_PLATE) {
                defaultTarget = fullest(memberViews).id();
                unified = unifiedNameFor(memberViews, docNames);
                reason = "同じ車号 " + memberViews.get(0).plateNo() + (r.highEvidence()
                        ? "・名前の書き方だけ違う（空白／全半角／旧字体）" : "・名前が別の档の前置き（姓だけ・名が途中まで）");
            }
            out.add(new Internal(new Group(key, r.kind(), confidence, reason, defaultTarget,
                    memberViews, documentsStayingBehind(r.ids()), unified), r.g1()));
        }
        List<ReadOnlyGroup> readOnly = new ArrayList<>();
        for (SamePlateSurnameMergeService.Skipped sk : g1Plan.skipped()) {
            List<Member> members = sk.members().stream().map(m -> rows.get(m.id())).filter(Objects::nonNull).map(Row::view).toList();
            if (members.size() >= 2) readOnly.add(new ReadOnlyGroup(Kind.PLATE_SURNAME, "車号 " + sk.plateNo() + "：" + sk.reason(), members));
        }
        return new Computed(out, readOnly);
    }

    private static boolean mixedCorporateAndPersonal(List<Row> members) {
        boolean corp = false, person = false;
        for (Row m : members) {
            if (CustomerCategoryResolver.isCorporate(m.view().customerKind(), m.view().name(), m.view().invoiceRegistration())) corp = true;
            else person = true;
        }
        return corp && person;
    }

    private static boolean birthDatesContradict(List<Row> members) {
        LocalDate first = null;
        for (Row m : members) {
            LocalDate b = m.view().birthDate();
            if (b == null) continue;
            if (first == null) first = b;
            else if (!first.equals(b)) return true;
        }
        return false;
    }

    // ── G4 同規範化名＋同車号（名前の書き方だけ違う：空白・全半角・旧字体。車牌各項が矛盾しない）──

    /** sameKey＝全員が同じ規範化名（HIGH）。false＝名前が別档の前置きを含む（MANUAL） */
    private record NamePlateGroup(List<Long> ids, boolean sameKey) {}

    private List<NamePlateGroup> sameNamePlateGroups() {
        record P(long id, String name, String key, String plateNo, String region, String cls, String kana) {}
        List<P> people = new ArrayList<>();
        jdbc.query("SELECT id, name, plate_no, COALESCE(plate_region, region) AS plate_region, plate_class, plate_kana, customer_kind, invoice_registration "
                + "FROM customers WHERE merged_into_customer_id IS NULL AND COALESCE(is_test, false) = false "
                + "AND plate_no IS NOT NULL AND plate_no <> '' AND plate_no <> '0' AND COALESCE(plate_is_placeholder, false) = false", rs -> {
            String name = rs.getString("name");
            if (CustomerCategoryResolver.isCorporate(rs.getString("customer_kind"), name, rs.getString("invoice_registration"))) return;
            String nk = com.scrapmetalrecycling.util.CounterDocumentMatch.nameKey(name);
            if (nk.isEmpty()) return;
            people.add(new P(rs.getLong("id"), name, nk, rs.getString("plate_no"), rs.getString("plate_region"),
                    rs.getString("plate_class"), rs.getString("plate_kana")));
        });
        Map<String, List<P>> byPlate = new LinkedHashMap<>();
        for (P p : people) byPlate.computeIfAbsent(p.plateNo(), k -> new ArrayList<>()).add(p);
        List<NamePlateGroup> out = new ArrayList<>();
        for (List<P> same : byPlate.values()) {
            if (same.size() < 2) continue;
            // 辺: 規範化名が同じ、または一方が他方の前置き（短い方が 2 字以上）。車牌の各項が矛盾しない組だけ
            Map<Long, Long> parent = new HashMap<>();
            for (P p : same) parent.put(p.id(), p.id());
            for (int i = 0; i < same.size(); i++) {
                for (int j = i + 1; j < same.size(); j++) {
                    P x = same.get(i), y = same.get(j);
                    boolean related = x.key().equals(y.key())
                            || (x.key().length() >= 2 && y.key().startsWith(x.key()))
                            || (y.key().length() >= 2 && x.key().startsWith(y.key()));
                    if (related && partCompatible(x.region(), y.region()) && partCompatible(x.cls(), y.cls()) && partCompatible(x.kana(), y.kana())) {
                        union(parent, x.id(), y.id());
                    }
                }
            }
            Map<Long, List<P>> comps = new LinkedHashMap<>();
            for (P p : same) comps.computeIfAbsent(find(parent, p.id()), k -> new ArrayList<>()).add(p);
            for (List<P> comp : comps.values()) {
                if (comp.size() < 2) continue;
                // 連鎖で別人を束ねないよう、成員どうしが全部つながる（全員が互いに車牌が矛盾しない）ときだけ出す
                boolean allCompatible = true;
                for (int i = 0; i < comp.size() && allCompatible; i++) {
                    for (int j = i + 1; j < comp.size() && allCompatible; j++) {
                        P x = comp.get(i), y = comp.get(j);
                        allCompatible = partCompatible(x.region(), y.region()) && partCompatible(x.cls(), y.cls()) && partCompatible(x.kana(), y.kana());
                    }
                }
                if (!allCompatible) continue;
                // 全員の名前が「いちばん長い名前の前置き」に並ぶときだけ（別々の全名＝家族かもしれないものは組にしない）
                String longest = comp.stream().map(P::key).max(Comparator.comparingInt(String::length)).orElse("");
                if (!comp.stream().allMatch(x -> longest.startsWith(x.key()))) continue;
                boolean sameKey = comp.stream().map(P::key).distinct().count() == 1;
                out.add(new NamePlateGroup(comp.stream().map(P::id).sorted().toList(), sameKey));
            }
        }
        return out;
    }

    /** 車牌の 1 項: どちらかが空か、同じなら矛盾しない */
    static boolean partCompatible(String a, String b) {
        return !notBlank(a) || !notBlank(b) || a.strip().equals(b.strip());
    }

    /** 残す档案の既定: 情報がいちばん多い档案（空でない項目＋車牌三項＋証件・伝票）。同点は番号が小さい方 */
    static Member fullest(List<Member> members) {
        return members.stream().max(Comparator.comparingInt(DuplicateCustomerWorkbenchService::fullness)
                .thenComparing(Comparator.comparingLong(Member::id).reversed())).orElseThrow();
    }

    private static int fullness(Member m) {
        int n = 0;
        for (String v : new String[]{m.nameKana(), m.phone(), m.address(), m.invoiceRegistration()}) if (notBlank(v)) n++;
        if (m.birthDate() != null) n++;
        if (notBlank(m.plateRegion()) || notBlank(m.plateClass()) || notBlank(m.plateKana())) n += 3;
        if (m.idDocuments() > 0) n += 2;
        return n * 100 + Math.min(m.liveSlips(), 99);
    }

    /**
     * 統一名: 証件OCR名（最長名と同じ規範化名のものだけ）→ なければ空白つきの写法 → なければ「いちばん長い名前の中で情報が最も多い档案」の名前。
     * 空白は 1 つの半角空白に整える（空白を新しく足すことはしない）。旧字体／新字体の食い違いを証件なしでは決められないので、その場合は残す档案の名前を使う。
     */
    static String unifiedNameFor(List<Member> members, Map<Long, String> docNames) {
        // いちばん長い規範化名＝統合後に残したい「全名」
        String longestKey = members.stream().map(m -> com.scrapmetalrecycling.util.CounterDocumentMatch.nameKey(m.name()))
                .max(Comparator.comparingInt(String::length)).orElse("");
        for (Member m : members) {
            String ocr = docNames.get(m.id());
            if (notBlank(ocr) && com.scrapmetalrecycling.util.CounterDocumentMatch.nameKey(ocr).equals(longestKey)) return collapse(ocr);
        }
        List<Member> full = members.stream()
                .filter(m -> com.scrapmetalrecycling.util.CounterDocumentMatch.nameKey(m.name()).equals(longestKey)).toList();
        List<String> forms = full.stream().map(m -> collapse(m.name())).distinct().toList();
        List<String> spaced = forms.stream().filter(x -> x.indexOf(' ') > 0).toList();
        if (spaced.size() == 1) return spaced.get(0);
        // 空白のない全名はそのまま使う。姓／名の境目は推測しない（「田村」＋「田村原弘己」を「田村 原弘己」にしてしまう恐れ）。
        // 前置き組（MANUAL）は人が確かめ、必要なら名前を勾選／改名で直す。
        return collapse(fullest(full).name());
    }

    private static String collapse(String s) { return s == null ? "" : s.replaceAll("[\\s\u3000]+", " ").strip(); }

    /** 証件 FRONT の氏名（新しい順の最初）。氏名の行に混ざった生年月日は落とす */
    private Map<Long, String> latestDocumentNames(Collection<Long> ids) {
        Map<Long, String> out = new HashMap<>();
        if (ids.isEmpty()) return out;
        jdbc.query("SELECT customer_id, id_name FROM customer_id_documents WHERE customer_id IN (" + literalIds(ids) + ") "
                + "AND side = 'FRONT' AND contact_id IS NULL AND COALESCE(is_test, false) = false "
                + "AND id_name IS NOT NULL AND id_name <> '' ORDER BY created_at DESC, id DESC", rs -> {
            out.putIfAbsent(rs.getLong("customer_id"), com.scrapmetalrecycling.util.CounterDocumentMatch.cleanedDocumentName(rs.getString("id_name")));
        });
        return out;
    }

    // ── G2 同証件 ──

    private record Comp(List<Long> ids, boolean high) {}

    private List<Comp> documentComponents() {
        String docs = "WITH docs AS (SELECT d.customer_id, d.id_birth_date, "
                + "regexp_replace(coalesce(d.id_name, ''), '[[:space:]　]+', '', 'g') AS name_key, nullif(d.doc_type, '') AS doc_type, "
                + "nullif(regexp_replace(coalesce(d.doc_no, ''), '[^0-9A-Za-z]', '', 'g'), '') AS doc_no "
                + "FROM customer_id_documents d JOIN customers c ON c.id = d.customer_id "
                + "WHERE d.side = 'FRONT' AND d.contact_id IS NULL AND c.merged_into_customer_id IS NULL "
                + "AND COALESCE(c.is_test, false) = false AND COALESCE(d.is_test, false) = false) ";
        List<List<Long>> byNo = idArrays(docs + "SELECT array_agg(DISTINCT customer_id ORDER BY customer_id) FROM docs "
                + "WHERE doc_no IS NOT NULL AND doc_type IS NOT NULL AND length(doc_no) >= " + MIN_DOC_NO_LENGTH + " "
                + "GROUP BY doc_type, doc_no HAVING count(DISTINCT customer_id) > 1");
        List<List<Long>> byName = idArrays(docs + "SELECT array_agg(DISTINCT customer_id ORDER BY customer_id) FROM docs "
                + "WHERE id_birth_date IS NOT NULL AND name_key <> '' GROUP BY id_birth_date, name_key HAVING count(DISTINCT customer_id) > 1");

        List<Set<Long>> highComps = components(byNo);
        List<List<Long>> all = new ArrayList<>(byNo);
        all.addAll(byName);
        List<Comp> out = new ArrayList<>();
        for (Set<Long> comp : components(all)) {
            boolean high = highComps.stream().anyMatch(h -> h.equals(comp));   // 証件番号の一致だけで全員がつながる組
            out.add(new Comp(comp.stream().sorted().toList(), high));
        }
        return out;
    }

    /** 辺（同じ組の id 列）から連結成分を作る（union-find） */
    static List<Set<Long>> components(List<List<Long>> edges) {
        Map<Long, Long> parent = new HashMap<>();
        for (List<Long> e : edges) {
            for (Long id : e) parent.putIfAbsent(id, id);
            for (int i = 1; i < e.size(); i++) union(parent, e.get(0), e.get(i));
        }
        Map<Long, Set<Long>> byRoot = new LinkedHashMap<>();
        for (Long id : new TreeSet<>(parent.keySet())) byRoot.computeIfAbsent(find(parent, id), k -> new TreeSet<>()).add(id);
        return new ArrayList<>(byRoot.values());
    }

    private static Long find(Map<Long, Long> parent, Long x) {
        Long r = x;
        while (!parent.get(r).equals(r)) r = parent.get(r);
        return r;
    }

    private static void union(Map<Long, Long> parent, Long a, Long b) {
        Long ra = find(parent, a), rb = find(parent, b);
        if (!ra.equals(rb)) parent.put(Math.max(ra, rb), Math.min(ra, rb));
    }

    // ── G3 同登録番号 ──

    private List<List<Long>> invoiceGroups() {
        return idArrays("SELECT array_agg(id ORDER BY id) FROM (SELECT id, upper(regexp_replace(invoice_registration, '[^0-9A-Za-z]', '', 'g')) AS inv "
                + "FROM customers WHERE merged_into_customer_id IS NULL AND COALESCE(is_test, false) = false "
                + "AND NULLIF(btrim(invoice_registration), '') IS NOT NULL) t WHERE inv <> '' GROUP BY inv HAVING count(*) > 1");
    }

    private List<List<Long>> idArrays(String sql) {
        return jdbc.query(sql, (rs, i) -> {
            try {
                Object[] arr = (Object[]) rs.getArray(1).getArray();
                List<Long> ids = new ArrayList<>();
                for (Object o : arr) ids.add(((Number) o).longValue());
                return ids;
            } catch (java.sql.SQLException e) {
                throw new IllegalStateException(e);
            }
        });
    }

    // ── 成員の現在値・groupKey ──

    private record Row(Member view, String fingerprint) {}

    private Map<Long, Row> loadRows(Collection<Long> ids) {
        Map<Long, Row> out = new LinkedHashMap<>();
        if (ids.isEmpty()) return out;
        String list = literalIds(ids);
        jdbc.query("SELECT c.id, c.name, c.name_kana, c.plate_no, COALESCE(c.plate_region, c.region) AS plate_region, c.plate_class, c.plate_kana, "
                + "c.phone, c.address, c.invoice_registration, c.customer_kind, c.birth_date, c.created_at, c.updated_at, c.merged_into_customer_id, "
                + "(SELECT count(*) FROM slips s WHERE s.customer_id = c.id AND COALESCE(s.status, 'SAVED') <> 'VOID') AS live, "
                + "(SELECT max(s.transaction_date) FROM slips s WHERE s.customer_id = c.id AND COALESCE(s.status, 'SAVED') <> 'VOID') AS last_txn, "
                + "(SELECT count(*) FROM customer_id_documents d WHERE d.customer_id = c.id) AS docs, "
                + "(SELECT count(*) FROM customer_contacts k WHERE k.customer_id = c.id) AS contacts, "
                + "c.default_payment_method, c.closing_day, c.payment_day, "
                + "(SELECT COALESCE(sum(b.balance), 0) FROM customer_prepaid_balances b WHERE b.customer_id = c.id) AS prepaid, "
                + "(SELECT count(*) FROM purchase_payables p WHERE p.customer_id = c.id AND p.status IN ('UNPAID', 'PARTIAL')) AS open_payables "
                + "FROM customers c WHERE c.id IN (" + list + ") ORDER BY c.id", rs -> {
            long id = rs.getLong("id");
            java.sql.Date bd = rs.getDate("birth_date");
            java.sql.Date last = rs.getDate("last_txn");
            java.sql.Timestamp created = rs.getTimestamp("created_at");
            Member m = new Member(id, rs.getString("name"), rs.getString("name_kana"), rs.getString("plate_no"),
                    rs.getString("plate_region"), rs.getString("plate_class"), rs.getString("plate_kana"), rs.getString("phone"),
                    rs.getString("address"), rs.getString("invoice_registration"), rs.getString("customer_kind"),
                    bd == null ? null : bd.toLocalDate(), rs.getInt("live"), last == null ? null : last.toLocalDate(),
                    rs.getInt("docs"), rs.getInt("contacts"), created == null ? null : created.toLocalDateTime(),
                    rs.getString("default_payment_method"), (Integer) rs.getObject("closing_day"), (Integer) rs.getObject("payment_day"),
                    rs.getBigDecimal("prepaid"), rs.getInt("open_payables"));
            // 一覧に出さない項目（updated_at・統合先・かな）も含めて「プレビュー後に変わった」を検知する
            String fp = String.join("|", String.valueOf(id), String.valueOf(rs.getTimestamp("updated_at")), nz(m.name()), nz(m.nameKana()),
                    nz(m.plateNo()), nz(m.plateRegion()), nz(m.plateClass()), nz(m.plateKana()), nz(m.phone()), nz(m.address()),
                    nz(m.invoiceRegistration()), nz(m.customerKind()), String.valueOf(m.birthDate()),
                    String.valueOf(rs.getObject("merged_into_customer_id")));
            out.put(id, new Row(m, fp));
        });
        return out;
    }

    private static String nz(String s) { return s == null ? "" : s; }

    private static String groupKey(Kind kind, List<Row> members) {
        StringBuilder sb = new StringBuilder(kind.name());
        members.stream().sorted(Comparator.comparingLong(r -> r.view().id())).forEach(r -> sb.append('\n').append(r.fingerprint()));
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(sb.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 12; i++) hex.append(String.format("%02x", d[i]));
            return hex.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String literalIds(Collection<Long> ids) {
        StringBuilder sb = new StringBuilder();
        for (Long id : ids) {
            if (id == null) throw new IllegalArgumentException("客番号が null");
            if (sb.length() > 0) sb.append(',');
            sb.append(id.longValue());   // Long の数値だけを連結する（文字列は入らない）
        }
        return sb.toString();
    }

    /** 合併後も統合元に残る証件写しの数＝面（FRONT/BACK）ごとの「余り」（各面 1 枚だけが残す档案へ集まる） */
    private int documentsStayingBehind(List<Long> ids) {
        Integer n = jdbc.queryForObject("SELECT COALESCE(sum(cnt - 1), 0) FROM (SELECT count(*) AS cnt FROM customer_id_documents "
                + "WHERE customer_id IN (" + literalIds(ids) + ") GROUP BY side) t", Integer.class);
        return n == null ? 0 : n;
    }

    // ───────────────────────── 実行 ─────────────────────────

    /**
     * 承認された組だけを実行する。承認ごとに: 現在の計画に同じ groupKey が無い／残す档案が成員でない／勾選の指定が不正 → 実行せず報告。
     * 実行前に控え表を建て行数を照合する（合わなければ 1 組も実行せず例外）。
     */
    public ExecuteResult execute(List<Approval> approvals, String operatorName) {
        if (approvals == null || approvals.isEmpty()) throw new IllegalArgumentException("承認された組がありません");
        if (approvals.size() > MAX_GROUPS_PER_BATCH) {
            throw new IllegalArgumentException("1 回に実行できるのは " + MAX_GROUPS_PER_BATCH + " 組までです（" + approvals.size() + " 組）");
        }
        if (!running.compareAndSet(false, true)) throw new IllegalStateException("別の統合が実行中です。終わってからもう一度");
        try {
            return executeLocked(approvals, operatorName);
        } finally {
            running.set(false);
        }
    }

    private ExecuteResult executeLocked(List<Approval> approvals, String operatorName) {
        Map<String, Internal> current = new LinkedHashMap<>();
        planInternal().forEach(i -> current.put(i.view().groupKey(), i));

        record Selected(Internal group, long targetId, Map<String, Long> picks) {}
        List<Selected> selected = new ArrayList<>();
        List<GroupResult> results = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Approval a : approvals) {
            if (a == null || a.groupKey() == null) { results.add(skipped("", null, 0, "承認の形が不正"));   continue; }
            Internal g = current.get(a.groupKey());
            if (g == null) {
                results.add(skipped(a.groupKey(), null, a.targetId() == null ? 0 : a.targetId(),
                        "プレビュー後に変わった、または今は重複の候補ではない（実行しない）"));
                continue;
            }
            if (!seen.add(a.groupKey())) { results.add(skipped(a.groupKey(), g.view().kind(), g.view().defaultTargetId(), "同じ組が二重に承認されている")); continue; }
            long targetId = a.targetId() == null ? g.view().defaultTargetId() : a.targetId();
            Set<Long> memberIds = new LinkedHashSet<>();
            g.view().members().forEach(m -> memberIds.add(m.id()));
            if (!memberIds.contains(targetId)) { results.add(skipped(a.groupKey(), g.view().kind(), targetId, "残す顧客が組の成員ではない")); continue; }
            Map<String, Long> picks = a.picks() == null ? Map.of() : new TreeMap<>(a.picks());
            String bad = invalidPick(picks, memberIds, targetId);
            if (bad != null) { results.add(skipped(a.groupKey(), g.view().kind(), targetId, bad)); continue; }
            selected.add(new Selected(g, targetId, picks));
        }

        LocalDateTime started = LocalDateTime.now(JstBusinessDate.ZONE);
        String suffix = STAMP.format(started);
        Long batchId = insertBatch(operatorName, approvals.size(), suffix, started);
        List<Long> backupIds = new ArrayList<>();
        selected.forEach(s -> s.group().view().members().forEach(m -> backupIds.add(m.id())));
        try {
            if (!selected.isEmpty()) backup(backupIds, suffix);
        } catch (RuntimeException e) {
            finishBatch(batchId, 0, 0, selected.size(), "控えの作成/照合に失敗: " + shortMessage(e.getMessage()), results);
            throw e;
        }

        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        for (Selected s : selected) {
            Group view = s.group().view();
            List<Long> sourceIds = view.members().stream().map(Member::id).filter(id -> id != s.targetId()).sorted().toList();
            try {
                beforeGroupExecuted(view.groupKey());
                tx.executeWithoutResult(status -> executeOne(s.group(), s.targetId(), s.picks(), operatorName));
                Readback rb = readback(view, s.targetId(), sourceIds);
                results.add(new GroupResult(view.groupKey(), view.kind(), s.targetId(), sourceIds, true,
                        rb.ok() ? "統合した" : "統合したが回読に偏差あり（確認が必要）", rb,
                        rb.ok() ? Outcome.MERGED : Outcome.NEEDS_REVIEW));
            } catch (DriftException e) {
                results.add(new GroupResult(view.groupKey(), view.kind(), s.targetId(), sourceIds, false, "実行しない: " + e.getMessage(), null, Outcome.SKIPPED));
            } catch (RuntimeException e) {
                log.error("重複客户工作台 統合に失敗 kind={} target={}", view.kind(), s.targetId(), e);
                results.add(new GroupResult(view.groupKey(), view.kind(), s.targetId(), sourceIds, false,
                        "失敗（この組は元のまま）: " + shortMessage(e.getMessage()), null, Outcome.FAILED));
            }
        }
        int merged = (int) results.stream().filter(GroupResult::merged).count();
        int failed = (int) results.stream().filter(r -> r.outcome() == Outcome.FAILED).count();
        int skipped = results.size() - merged - failed;
        finishBatch(batchId, merged, failed, skipped, null, results);
        return new ExecuteResult(batchId, suffix, approvals.size(), merged, skipped, failed, results);
    }

    private static GroupResult skipped(String key, Kind kind, long targetId, String note) {
        return new GroupResult(key, kind, targetId, List.of(), false, "実行しない: " + note, null, Outcome.SKIPPED);
    }

    private static String invalidPick(Map<String, Long> picks, Set<Long> memberIds, long targetId) {
        for (Map.Entry<String, Long> e : picks.entrySet()) {
            if (!PICKABLE_FIELDS.contains(e.getKey())) return "勾選できない項目: " + e.getKey();
            if (e.getValue() == null || e.getValue() == targetId || !memberIds.contains(e.getValue())) {
                return "勾選の出どころが統合元の成員ではない: " + e.getKey();
            }
        }
        return null;
    }

    /** 1 組を実行する（事務の中）。ロック → 再照合 → 合併 → 補う/勾選 */
    private void executeOne(Internal g, long targetId, Map<String, Long> picks, String operatorName) {
        jdbc.queryForObject("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(?))) l", Integer.class, LOCK_NAME);
        List<Long> ids = g.view().members().stream().map(Member::id).sorted().toList();
        for (Long id : ids) customerMapper.selectByIdForUpdate(id);   // 昇順で行ロック（CustomerMergeService と同じ順）
        Map<Long, Row> rows = loadRows(ids);
        if (rows.size() != ids.size()) throw new DriftException("成員の顧客が見つからない");
        String now = groupKey(g.view().kind(), new ArrayList<>(rows.values()));
        if (!now.equals(g.view().groupKey())) throw new DriftException("ロックを取った時点で成員が変わっていた");

        List<Long> sourceIds = ids.stream().filter(id -> id != targetId).toList();
        Customer before = customerMapper.selectById(targetId);   // 項目ごとの旧→新を残すための合併前の姿
        if (g.g1() != null) {
            samePlateService.mergeOne(rebuildG1(g.g1(), targetId), operatorName);
        } else {
            for (Long sourceId : sourceIds) mergeService.merge(targetId, sourceId, REASON + " " + g.view().kind().name(), operatorName);
            fillEmpty(targetId, sourceIds);
            if (g.view().kind() == Kind.SAME_NAME_PLATE && !picks.containsKey("name")) applyUnifiedName(targetId, sourceIds, g.view().unifiedName());
        }
        applyPicks(targetId, sourceIds, picks);
        recordFieldChanges(g.view().kind(), before, customerMapper.selectById(targetId), sourceIds, operatorName);
    }

    /** customer_events に残す旧→新の形式（⑦・E と同じ {"field","from","to"}）＋来源。登録番号は状態・照会日時も別項目で残す */
    public static final String CONTACT_INFO_CHANGE = CustomerService.CONTACT_INFO_CHANGE;
    /** 事件の来源は<b>コード</b>で残す（画面が三言語に訳す。文言を DB に焼かない）。他の書き口: ID_FILL（証件補全）／COUNTER_CONTACT（受付の客情報） */
    public static final String EVENT_SOURCE = "DUP_WORKBENCH";
    private static final com.fasterxml.jackson.databind.ObjectMapper EVENT_JSON = new com.fasterxml.jackson.databind.ObjectMapper();

    /**
     * 残す档案の項目が合併で実際に変わったものを 1 項目ずつ customer_events に旧→新で残す（自動の空欄補完・勾選の上書き・
     * G1 の全名への更新を問わず）。旧値は控え表にも在るが、控え表は後で消すので、台帳側の追跡はここが本体。
     */
    private void recordFieldChanges(Kind kind, Customer before, Customer after, List<Long> sourceIds, String operatorName) {
        Map<String, String[]> changes = new LinkedHashMap<>();
        diff(changes, "name", before.getName(), after.getName());
        diff(changes, "nameKana", before.getNameKana(), after.getNameKana());
        diff(changes, "phone", before.getPhone(), after.getPhone());
        diff(changes, "address", before.getAddress(), after.getAddress());
        diff(changes, "postalCode", before.getPostalCode(), after.getPostalCode());
        diff(changes, "occupation", before.getOccupation(), after.getOccupation());
        diff(changes, "birthDate", before.getBirthDate(), after.getBirthDate());
        diff(changes, "invoiceRegistration", before.getInvoiceRegistration(), after.getInvoiceRegistration());
        diff(changes, "invoiceRegistrationStatus", before.getInvoiceRegistrationStatus(), after.getInvoiceRegistrationStatus());
        diff(changes, "invoiceRegistrationVerifiedAt", before.getInvoiceRegistrationVerifiedAt(), after.getInvoiceRegistrationVerifiedAt());
        diff(changes, "idDocumentType", before.getIdDocumentType(), after.getIdDocumentType());
        // 証件番号は全桁を事件に残さない（伏せ字。E1 と同じ IdDocumentMask）
        diff(changes, "idDocumentNo", before.getIdDocumentNo() == null ? null : com.scrapmetalrecycling.util.IdDocumentMask.mask(before.getIdDocumentNo()),
                after.getIdDocumentNo() == null ? null : com.scrapmetalrecycling.util.IdDocumentMask.mask(after.getIdDocumentNo()));
        diff(changes, "plateRegion", before.getPlateRegion(), after.getPlateRegion());
        diff(changes, "plateClass", before.getPlateClass(), after.getPlateClass());
        diff(changes, "plateKana", before.getPlateKana(), after.getPlateKana());
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        for (Map.Entry<String, String[]> e : changes.entrySet()) {
            String content;
            try {
                content = EVENT_JSON.writeValueAsString(Map.of("field", e.getKey(), "from", e.getValue()[0], "to", e.getValue()[1],
                        "source", EVENT_SOURCE, "kind", kind.name(), "mergedFrom", sourceIds));
            } catch (Exception ex) {
                throw new IllegalStateException("留痕を作れません", ex);
            }
            jdbc.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) VALUES (?, ?, ?, ?, ?)",
                    after.getId(), CONTACT_INFO_CHANGE, content, operatorName == null ? "" : operatorName, now);
        }
    }

    private static void diff(Map<String, String[]> out, String field, Object from, Object to) {
        if (Objects.equals(from, to)) return;
        out.put(field, new String[]{from == null ? "" : String.valueOf(from), to == null ? "" : String.valueOf(to)});
    }

    /** G1 の組の「残す档案」を操作員が選び直したとき、同じ成員で target だけ付け替える */
    private static SamePlateSurnameMergeService.Group rebuildG1(SamePlateSurnameMergeService.Group g, long targetId) {
        if (g.target().id() == targetId) return g;
        List<SamePlateSurnameMergeService.Profile> all = new ArrayList<>();
        all.add(g.target());
        all.addAll(g.sources());
        SamePlateSurnameMergeService.Profile target = all.stream().filter(p -> p.id() == targetId).findFirst().orElseThrow();
        List<SamePlateSurnameMergeService.Profile> sources = all.stream().filter(p -> p.id() != targetId)
                .sorted(Comparator.comparingLong(SamePlateSurnameMergeService.Profile::id)).toList();
        return new SamePlateSurnameMergeService.Group(g.plateNo(), target, sources, g.full(), g.finalState());
    }

    /** 残す档案の空欄だけを、統合元（番号の小さい順）の最初の非空の値で補う。埋まっている値は触らない */
    private void fillEmpty(long targetId, List<Long> sourceIds) {
        Customer target = customerMapper.selectById(targetId);
        List<Customer> sources = sourceIds.stream().sorted().map(customerMapper::selectById).filter(Objects::nonNull).toList();
        UpdateWrapper<Customer> w = new UpdateWrapper<Customer>().eq("id", targetId).set("updated_at", LocalDateTime.now(JstBusinessDate.ZONE));
        if (!notBlank(target.getNameKana())) first(sources, Customer::getNameKana).ifPresent(v -> w.set("name_kana", v));
        if (!notBlank(target.getAddress())) first(sources, Customer::getAddress).ifPresent(v -> w.set("address", v));
        if (!notBlank(target.getPhone())) first(sources, Customer::getPhone).ifPresent(v -> w.set("phone", v));
        if (!notBlank(target.getPostalCode())) first(sources, Customer::getPostalCode).ifPresent(v -> w.set("postal_code", v));
        if (!notBlank(target.getOccupation())) first(sources, Customer::getOccupation).ifPresent(v -> w.set("occupation", v));
        if (target.getBirthDate() == null) sources.stream().map(Customer::getBirthDate).filter(Objects::nonNull).findFirst().ifPresent(v -> w.set("birth_date", v));
        if (!notBlank(target.getInvoiceRegistration())) {
            sources.stream().filter(s -> notBlank(s.getInvoiceRegistration())).findFirst().ifPresent(s -> {
                w.set("invoice_registration", s.getInvoiceRegistration());
                w.set("invoice_registration_status", s.getInvoiceRegistrationStatus());
                w.set("invoice_registration_verified_at", s.getInvoiceRegistrationVerifiedAt());
                w.set("invoice_registration_verification_source", s.getInvoiceRegistrationVerificationSource());
            });
        }
        if (!notBlank(target.getPlateRegion()) && !notBlank(target.getPlateClass()) && !notBlank(target.getPlateKana())) {
            sources.stream().filter(s -> notBlank(s.getPlateRegion()) || notBlank(s.getPlateClass()) || notBlank(s.getPlateKana())).findFirst().ifPresent(s -> {
                w.set("plate_region", s.getPlateRegion());
                w.set("region", s.getPlateRegion());
                w.set("plate_class", s.getPlateClass());
                w.set("plate_kana", s.getPlateKana());
            });
        }
        releaseRetiredPlateKey(targetId, sourceIds, target.getName());
        customerMapper.update(null, w);
    }

    private static java.util.Optional<String> first(List<Customer> list, java.util.function.Function<Customer, String> f) {
        return list.stream().map(f).filter(DuplicateCustomerWorkbenchService::notBlank).findFirst();
    }

    /** 勾選された項目だけ、指定された統合元の値で上書きする（旧い名前は旧名として残す） */
    private void applyPicks(long targetId, List<Long> sourceIds, Map<String, Long> picks) {
        if (picks.isEmpty()) return;
        Customer target = customerMapper.selectById(targetId);
        UpdateWrapper<Customer> w = new UpdateWrapper<Customer>().eq("id", targetId).set("updated_at", LocalDateTime.now(JstBusinessDate.ZONE));
        String newName = null;
        for (Map.Entry<String, Long> pick : picks.entrySet()) {
            if (!sourceIds.contains(pick.getValue())) throw new IllegalStateException("勾選の出どころが成員でない: " + pick.getKey());
            Customer src = customerMapper.selectById(pick.getValue());
            switch (pick.getKey()) {
                case "name" -> {
                    requireValue(src.getName(), "name");
                    newName = src.getName();
                    w.set("name", newName).set("pinyin", PinyinUtil.toPinyin(newName)).set("pinyin_initial", PinyinUtil.toPinyinInitial(newName));
                }
                case "nameKana" -> w.set("name_kana", requireValue(src.getNameKana(), "nameKana"));
                case "phone" -> w.set("phone", requireValue(src.getPhone(), "phone"));
                case "address" -> {
                    w.set("address", requireValue(src.getAddress(), "address"));
                    w.set("postal_code", src.getPostalCode());   // 住所と郵便番号は一組（住所だけ換えて古い郵便番号を残さない）
                }
                case "occupation" -> w.set("occupation", requireValue(src.getOccupation(), "occupation"));
                case "birthDate" -> {
                    if (src.getBirthDate() == null) throw new IllegalStateException("勾選した統合元の値が空: birthDate");
                    w.set("birth_date", src.getBirthDate());
                }
                case "invoiceRegistration" -> {
                    w.set("invoice_registration", requireValue(src.getInvoiceRegistration(), "invoiceRegistration"));
                    w.set("invoice_registration_status", src.getInvoiceRegistrationStatus());
                    w.set("invoice_registration_verified_at", src.getInvoiceRegistrationVerifiedAt());
                    w.set("invoice_registration_verification_source", src.getInvoiceRegistrationVerificationSource());
                }
                case "plateDetail" -> {
                    if (!notBlank(src.getPlateRegion()) && !notBlank(src.getPlateClass()) && !notBlank(src.getPlateKana())) {
                        throw new IllegalStateException("勾選した統合元の値が空: plateDetail");
                    }
                    w.set("plate_region", src.getPlateRegion()).set("region", src.getPlateRegion())
                            .set("plate_class", src.getPlateClass()).set("plate_kana", src.getPlateKana());
                }
                default -> throw new IllegalStateException("勾選できない項目: " + pick.getKey());
            }
        }
        releaseRetiredPlateKey(targetId, sourceIds, newName != null ? newName : target.getName());
        customerMapper.update(null, w);
        if (newName != null && !Objects.equals(newName, target.getName())) {
            formerIdentityMapper.insert(CustomerFormerIdentity.builder().customerId(targetId).formerName(target.getName())
                    .sourceCustomerId(targetId).createdAt(LocalDateTime.now(JstBusinessDate.ZONE)).build());
        }
    }

    /**
     * 統合済みの行（退役行）が一意索引 uk_customer_plate_full（車牌五項＋車号＋名前）を占め続ける。残す档案へ書く名前が退役行の
     * 名前と同じになると、車牌五項まで同じなら<b>書く瞬間に</b>衝突する。G1（SamePlateSurnameMergeService.mergeOne）と同じく、
     * <b>書く前に</b>同名の退役行だけ車号を外す（元の値は控え表・customer_merges・former_identities に残る）。
     */
    private void releaseRetiredPlateKey(long targetId, List<Long> sourceIds, String nameToBeWritten) {
        for (Long sourceId : sourceIds) {
            jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ? AND merged_into_customer_id = ? AND name = ?",
                    sourceId, targetId, nameToBeWritten);
        }
    }

    /** G4: 残す档案の名前を統一名へ（勾選で名前を選んだときは使わない）。旧い名前は旧名に残す */
    private void applyUnifiedName(long targetId, List<Long> sourceIds, String unified) {
        if (!notBlank(unified)) return;
        Customer target = customerMapper.selectById(targetId);
        if (target == null || unified.equals(target.getName())) return;
        releaseRetiredPlateKey(targetId, sourceIds, unified);
        customerMapper.update(null, new UpdateWrapper<Customer>().eq("id", targetId)
                .set("name", unified).set("pinyin", PinyinUtil.toPinyin(unified)).set("pinyin_initial", PinyinUtil.toPinyinInitial(unified))
                .set("updated_at", LocalDateTime.now(JstBusinessDate.ZONE)));
        formerIdentityMapper.insert(CustomerFormerIdentity.builder().customerId(targetId).formerName(target.getName())
                .sourceCustomerId(targetId).createdAt(LocalDateTime.now(JstBusinessDate.ZONE)).build());
    }

    private static String requireValue(String v, String field) {
        if (!notBlank(v)) throw new IllegalStateException("勾選した統合元の値が空: " + field);
        return v;
    }

    private static boolean notBlank(String s) { return s != null && !s.isBlank(); }

    // ───────────────────────── 控え・回読・バッチ記録 ─────────────────────────

    /** 控えを建てる表: 名前 → {元の行数を数える SQL の FROM/WHERE 部分, 控えの SELECT 列}。customers だけ全列 */
    private static final Map<String, String[]> BACKUPS = backupSpecs();

    private static Map<String, String[]> backupSpecs() {
        Map<String, String[]> m = new LinkedHashMap<>();
        m.put("customers_dup_backup_", new String[]{"customers c WHERE c.id IN (%s)", "c.*"});
        m.put("slips_dup_backup_", new String[]{"slips c WHERE c.customer_id IN (%s)", "c.id AS slip_id, c.customer_id"});
        m.put("customer_id_documents_dup_backup_", new String[]{"customer_id_documents c WHERE c.customer_id IN (%s)", "c.id AS document_id, c.customer_id"});
        m.put("customer_contacts_dup_backup_", new String[]{"customer_contacts c WHERE c.customer_id IN (%s)", "c.id AS contact_id, c.customer_id"});
        m.put("customer_id_document_intake_dup_backup_", new String[]{"customer_id_document_intake c WHERE c.attached_customer_id IN (%s)", "c.id AS intake_id, c.attached_customer_id"});
        m.put("payments_dup_backup_", new String[]{"payments c WHERE c.customer_id IN (%s)", "c.id AS payment_id, c.customer_id"});
        m.put("invoices_dup_backup_", new String[]{"invoices c WHERE c.customer_id IN (%s)", "c.id AS invoice_id, c.customer_id"});
        m.put("shipments_dup_backup_", new String[]{"shipments c WHERE c.customer_id IN (%s)", "c.id AS shipment_id, c.customer_id"});
        return m;
    }

    /**
     * 実行前の控え: 関係する客の行と、動かされる参照（伝票・証件・司機・預かり証件・入金・請求・出荷）の id→客 の対応。
     * 戻すときの材料（手順書は handoff。ボタンではない）。作ったあとに表ごと元の行数と照合する。
     */
    private void backup(List<Long> ids, String suffix) {
        String list = literalIds(new TreeSet<>(ids));
        for (Map.Entry<String, String[]> e : BACKUPS.entrySet()) {
            String table = e.getKey() + suffix;
            String from = String.format(e.getValue()[0], list);
            jdbc.execute("CREATE TABLE " + table + " AS SELECT " + e.getValue()[1] + " FROM " + from);
        }
        afterBackupCreated(suffix);
        for (Map.Entry<String, String[]> e : BACKUPS.entrySet()) {
            String table = e.getKey() + suffix;
            Long expected = jdbc.queryForObject("SELECT count(*) FROM " + String.format(e.getValue()[0], list), Long.class);
            Long actual = jdbc.queryForObject("SELECT count(*) FROM " + table, Long.class);
            if (expected == null || !expected.equals(actual)) {
                throw new IllegalStateException("実行前の控え表の行数が元と合わない（" + table + " 控え " + actual + " / 元 " + expected
                        + "）。統合は 1 組も実行していない");
            }
        }
    }

    /** テスト用の継ぎ目: 計画の数え直しの後・組の事務に入る直前（この隙間の変更は事務の中の再照合だけが止める）。本番では何もしない */
    public void beforeGroupExecuted(String groupKey) {
        // 何もしない
    }

    /** テスト用の継ぎ目: 控えを建てた直後・行数照合の直前に呼ばれる（本番では何もしない） */
    public void afterBackupCreated(String suffix) {
        // 何もしない。IT が控えの行を壊して「照合で止まる」ことを確かめるために公開している
    }

    private Readback readback(Group view, long targetId, List<Long> sourceIds) {
        List<Long> all = new ArrayList<>(sourceIds);
        all.add(targetId);
        int expected = view.members().stream().mapToInt(Member::liveSlips).sum();
        Map<String, Object> t = jdbc.queryForMap("SELECT name, merged_into_customer_id FROM customers WHERE id = ?", targetId);
        int slips = jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ? AND COALESCE(status, 'SAVED') <> 'VOID'", Integer.class, targetId);
        List<Long> notMerged = new ArrayList<>();
        for (Long id : sourceIds) {
            Long into = jdbc.queryForObject("SELECT merged_into_customer_id FROM customers WHERE id = ?", Long.class, id);
            if (into == null || into != targetId) notMerged.add(id);
        }
        int active = jdbc.queryForObject("SELECT count(*) FROM customers WHERE id IN (" + literalIds(all) + ") AND merged_into_customer_id IS NULL", Integer.class);
        int docsOnTarget = jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id = ?", Integer.class, targetId);
        int docsLeft = jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id IN (" + literalIds(sourceIds) + ")", Integer.class);
        int former = jdbc.queryForObject("SELECT count(*) FROM customer_former_identities WHERE customer_id = ?", Integer.class, targetId);
        boolean ok = t.get("merged_into_customer_id") == null && slips == expected && notMerged.isEmpty() && active == 1;
        return new Readback((String) t.get("name"), active, slips, expected, notMerged, docsOnTarget, docsLeft, former, ok);
    }

    private Long insertBatch(String operator, int requested, String suffix, LocalDateTime started) {
        return jdbc.queryForObject("INSERT INTO customer_merge_batches (operator_name, requested_count, backup_suffix, started_at) "
                + "VALUES (?, ?, ?, ?) RETURNING id", Long.class, operator == null ? "" : operator, requested, suffix, started);
    }

    private void finishBatch(Long batchId, int merged, int failed, int skipped, String note, List<GroupResult> results) {
        StringBuilder detail = new StringBuilder("[");
        for (GroupResult r : results) {
            if (detail.length() > 1) detail.append(',');
            detail.append("{\"groupKey\":\"").append(r.groupKey()).append("\",\"kind\":\"").append(r.kind()).append("\",\"target\":")
                    .append(r.targetId()).append(",\"merged\":").append(r.merged()).append('}');
        }
        detail.append(']');
        jdbc.update("UPDATE customer_merge_batches SET merged_count = ?, failed_count = ?, skipped_count = ?, note = ?, detail_json = ?, finished_at = ? WHERE id = ?",
                merged, failed, skipped, note, detail.toString(), LocalDateTime.now(JstBusinessDate.ZONE), batchId);
    }

    /** DB 例外は SQL まで丸ごと入っているので、人が読む 1 行（最初の ERROR: の行・200 字まで）にする */
    static String shortMessage(String message) {
        return SamePlateSurnameMergeService.shortMessage(message);
    }
}
