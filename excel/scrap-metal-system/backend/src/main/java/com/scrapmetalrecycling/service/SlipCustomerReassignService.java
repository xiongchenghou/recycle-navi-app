package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.exception.SlipConflictException;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * 🔴 伝票の「お客様を付け替える」（大王 2026-10-15 草稿 v2 承認・車号 6000 の打ち間違い事故の事後の出口）。
 *
 * <p>車号の打ち間違いは当場では誰にも分からない（大王「当场你怎么知道，我怎么知道」）。だから事前に止めず、
 * 後から<b>人が</b>正しいお客様を指定して伝票を移す。系统は自分で付け替え・統合・上書きをしない（裁定 9・10・18・70）。</p>
 *
 * <h2>動くもの / 動かないもの</h2>
 * <ul>
 *   <li>動く: 伝票の客（id・名前・区分の控え）、買掛金の客、出納帳の客名、顧客統計（元→先へ移す）、
 *       受付・署名の客、この受付の証件（<b>まだ誰にも付いていない</b>ときだけ・先に同じ面の写しが在れば付けない）、
 *       法定台帳の行（前の内容はトリガー V119 が追記で残す）、印刷の控え（在れば版を 1 つ足す・古い版は残す）</li>
 *   <li>🔴 動かない: <b>金額・明細・状態・差し引き</b>（出納帳の金額も）。<b>元のお客様は消さない</b>
 *       （取引 0 件になっても档案は残る）。元の客に既に付いた証件は動かさない。</li>
 *   <li>車号: 先の档案に車号が在ればそれへ揃える。無ければ伝票の車号のまま・档案へは<b>書かない</b>
 *       （打ち間違えた車号を正しい客の档案へ持ち込まない）。</li>
 * </ul>
 *
 * <h2>止めるもの（作廃して作り直す道は残る）</h2>
 * 販売伝票（売掛・請求の客が絡む）・拆単の束・作廃済み・買掛金に支払いの消込が在るもの（支払は客単位）・
 * 1 つの受付に伝票が複数あるもの（受付と署名をどちらへ付けるか決められない）。
 */
@Slf4j
@Service
public class SlipCustomerReassignService {

    static final String ACTION = "REASSIGN_CUSTOMER";

    private final JdbcTemplate jdbc;
    private final SlipMapper slipMapper;
    private final CustomerMapper customerMapper;
    private final SlipLegalLedgerService legalLedger;
    private final SlipAuditService audit;
    private final ObjectMapper objectMapper;
    /** 単体テストでは null ＝ 証件を付けない／控えの版を足さない */
    @Autowired(required = false)
    private CustomerIdDocumentIntakeService intakes;
    @Autowired(required = false)
    private SlipPrintService printService;

    public SlipCustomerReassignService(JdbcTemplate jdbc, SlipMapper slipMapper, CustomerMapper customerMapper,
                                       SlipLegalLedgerService legalLedger, SlipAuditService audit,
                                       ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.slipMapper = slipMapper;
        this.customerMapper = customerMapper;
        this.legalLedger = legalLedger;
        this.audit = audit;
        this.objectMapper = objectMapper;
    }

    void wire(CustomerIdDocumentIntakeService intakes, SlipPrintService printService) {
        this.intakes = intakes;
        this.printService = printService;
    }

    // ========== 画面が開くときの材料 ==========

    public record Candidate(Long id, String name, String plateNo, LocalDateTime lastTransactionAt) {}

    /**
     * @param visitorName 今回の受付で証件を読んだ人（無ければ null）
     * @param blockedReason 付け替えられない理由（付け替えられるなら null）
     */
    public record Context(Long slipId, Integer slipNo, Integer version, Long customerId, String customerName,
                          String plateNo, String visitorName, boolean visitorHasDocument,
                          List<Candidate> sameNameCandidates, String blockedReason) {}

    @Transactional(readOnly = true)
    public Context context(Long slipId) {
        Slip slip = requireSlip(slipId);
        Visit visit = visitOf(slipId).orElse(null);
        String visitorName = visit == null ? null : visit.visitorName();
        List<Candidate> candidates = visitorName == null ? List.of() : sameName(visitorName);
        return new Context(slip.getId(), slip.getSlipNo(), slip.getVersion(), slip.getCustomerId(), slip.getCustomerName(),
                slip.getPlateNo(), visitorName, visit != null && visit.intakeId() != null, candidates, blockedReason(slip));
    }

    private List<Candidate> sameName(String name) {
        String key = normalizeName(name);
        if (key.isEmpty()) return List.of();
        return jdbc.query("SELECT id, name, plate_no, last_transaction_at FROM customers "
                        + "WHERE merged_into_customer_id IS NULL AND regexp_replace(name, '[[:space:]　]', '', 'g') = ? "
                        + "ORDER BY last_transaction_at DESC NULLS LAST, id DESC LIMIT 10",
                (rs, n) -> new Candidate(rs.getLong("id"), rs.getString("name"), rs.getString("plate_no"),
                        rs.getObject("last_transaction_at", LocalDateTime.class)), key);
    }

    static String normalizeName(String name) {
        return name == null ? "" : name.replaceAll("[\\s　]", "");
    }

    // ========== 付け替える ==========

    public record Result(Long slipId, Long fromCustomerId, Long toCustomerId, boolean documentAttached,
                         Integer printSnapshotVersion) {}

    @Transactional
    public Result reassign(Long slipId, Long targetCustomerId, Integer version, CurrentActor actor) {
        if (targetCustomerId == null) throw new IllegalArgumentException("付け替え先のお客様を選んでください");
        String operator = actor == null || actor.name() == null ? "" : actor.name();

        // 錠の順は伝票保存（SlipService.update）・統合と同じ: 客（id 昇順）→ 伝票
        Long lockedFrom = CounterSessionService.lockCustomersBeforeSlip(jdbc, slipId, targetCustomerId);
        jdbc.queryForList("SELECT id FROM slips WHERE id = ? FOR UPDATE", slipId);
        CounterSessionService.requireLockedSlipCustomer(jdbc, slipId, lockedFrom);

        Slip slip = requireSlip(slipId);
        if (version != null && !version.equals(slip.getVersion()))
            throw new SlipConflictException("伝票が他の画面で更新されました。再読込してください");
        String blocked = blockedReason(slip);
        if (blocked != null) throw new IllegalStateException(blocked);
        Long fromId = slip.getCustomerId();
        if (Objects.equals(fromId, targetCustomerId))
            throw new IllegalArgumentException("いまと同じお客様です");

        Map<String, Object> target = jdbc.queryForList(
                        "SELECT id, name, plate_no, plate_region, plate_class, plate_kana, region, customer_kind, "
                                + "plate_is_placeholder, invoice_registration FROM customers WHERE id = ? AND merged_into_customer_id IS NULL",
                        targetCustomerId).stream().findFirst()
                .orElseThrow(() -> new IllegalArgumentException("付け替え先のお客様が見つかりません（統合済みの可能性があります）"));
        String targetName = (String) target.get("name");

        Slip before = slipMapper.selectById(slipId);
        BigDecimal amount = slip.getTotalAmount() == null ? BigDecimal.ZERO : slip.getTotalAmount();

        // 車号: 先の档案に本物の車号が在るときだけ揃える（打ち間違いを先の档案へ持ち込まない）
        String targetPlate = (String) target.get("plate_no");
        boolean usePlate = targetPlate != null && !targetPlate.isBlank() && !"0".equals(targetPlate.trim())
                && !Boolean.TRUE.equals(target.get("plate_is_placeholder"));
        String category = categorySnapshot((String) target.get("customer_kind"), targetName,
                (String) target.get("invoice_registration"));
        // 取引表示（V132）は前の客の名前で選ばれた控え。先の客の名前と違えば外す（印刷は档案へ戻る）
        boolean keepProfile = profileNameMatches(slip.getTransactionProfileChoice(), targetName);

        int updated = jdbc.update("UPDATE slips SET customer_id = ?, customer_name = ?, customer_category = ?, "
                        + "plate_no = CASE WHEN ? THEN ? ELSE plate_no END, "
                        + "plate_region = CASE WHEN ? THEN ? ELSE plate_region END, "
                        + "plate_class = CASE WHEN ? THEN ? ELSE plate_class END, "
                        + "plate_kana = CASE WHEN ? THEN ? ELSE plate_kana END, "
                        + "region = CASE WHEN ? THEN ? ELSE region END, "
                        + "transaction_address = CASE WHEN ? THEN transaction_address ELSE NULL END, "
                        + "transaction_profile_choice = CASE WHEN ? THEN transaction_profile_choice ELSE NULL END, "
                        + "version = version + 1 WHERE id = ? AND version = ?",
                targetCustomerId, targetName, category,
                usePlate, targetPlate, usePlate, target.get("plate_region"), usePlate, target.get("plate_class"),
                usePlate, target.get("plate_kana"), usePlate, target.get("region"),
                keepProfile, keepProfile, slipId, slip.getVersion());
        if (updated == 0) throw new SlipConflictException("伝票が他の画面で更新されました。再読込してください");

        // 買掛金と出納帳: 客だけ。🔴 金額の列には触れない
        jdbc.update("UPDATE purchase_payables SET customer_id = ?, customer_name = ? WHERE slip_id = ?",
                targetCustomerId, targetName, slipId);
        jdbc.update("UPDATE cash_ledger_entries SET customer_name = ?, "
                        + "plate_no = CASE WHEN ? THEN ? ELSE plate_no END WHERE slip_id = ?",
                targetName, usePlate, targetPlate, slipId);

        // 顧客統計: 作成時に足した分を元から引き、先へ足す（SlipService.compensateCustomerStats と同じ口径）。
        // 🔴 伝票を書き換えた<b>後</b>に呼ぶ —— 戻す側は最終取引日を slips から引き直す
        if (fromId != null) customerMapper.revertTransactionStats(fromId, amount);
        customerMapper.updateTransactionStats(targetCustomerId, slip.getTransactionDate(), amount);

        // 受付と署名: この伝票だけの受付（複数伝票の受付は blockedReason で止めてある）
        Visit visit = visitOf(slipId).orElse(null);
        boolean attached = false;
        if (visit != null) {
            jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", targetCustomerId, visit.sessionId());
            jdbc.update("UPDATE counter_signatures SET customer_id = ? WHERE session_id = ?", targetCustomerId, visit.sessionId());
            attached = attachVisitDocument(visit, targetCustomerId, actor);
        }

        // 法定台帳: 組み直す。前の内容はトリガー（V119）が追記で残す。🔴 失敗したら付け替えごと戻す
        String origin = jdbc.queryForList("SELECT origin FROM slip_legal_ledger WHERE slip_id = ?", String.class, slipId)
                .stream().findFirst().orElse("WEB");
        legalLedger.upsertFor(slipId, SlipLegalLedgerService.Origin.valueOf(origin), operator);

        Slip after = slipMapper.selectById(slipId);
        audit.logActionRequired(after, ACTION, before, operator);

        Integer snapshotVersion = printService == null ? null
                : printService.snapshotAfterCustomerReassign(slipId, operator);

        log.info("お客様を付け替え: slipNo={} customerId {} → {}（documentAttached={} snapshot={} operator={}）",
                slip.getSlipNo(), fromId, targetCustomerId, attached, snapshotVersion, operator);
        return new Result(slipId, fromId, targetCustomerId, attached, snapshotVersion);
    }

    // ========== 止める条件（画面の灰色ボタンと同じ 1 か所） ==========

    String blockedReason(Slip slip) {
        if ("VOID".equals(slip.getStatus())) return "作廃済みの伝票は付け替えられません。先に復元してください";
        if ("SALE".equals(slip.getSlipType()))
            return "販売伝票は付け替えられません（売掛・請求の相手が変わるため）。作廃して作り直してください";
        if (slip.getSplitGroupKey() != null) return SlipService.SPLIT_MEMBER_LOCKED_MSG;
        Integer allocations = jdbc.queryForObject(
                "SELECT COUNT(*) FROM purchase_payment_allocations a JOIN purchase_payables p ON p.id = a.payable_id "
                        + "WHERE p.slip_id = ?", Integer.class, slip.getId());
        if (allocations != null && allocations > 0)
            return "この伝票の買掛金には支払いの消込があります。先に支払いの消込を外してください";
        Optional<UUID> session = CounterSessionService.sessionForSlip(jdbc, slip.getId());
        if (session.isPresent()) {
            Integer slips = jdbc.queryForObject("SELECT COUNT(*) FROM counter_session_slips WHERE session_id = ?",
                    Integer.class, session.get());
            if (slips != null && slips > 1)
                return "同じ受付に伝票が " + slips + " 枚あります。受付と署名をどちらへ付けるか決められないため付け替えられません";
        }
        return null;
    }

    // ========== 今回の受付 ==========

    private record Visit(UUID sessionId, Long intakeId, String visitorName) {}

    private Optional<Visit> visitOf(Long slipId) {
        Optional<UUID> session = CounterSessionService.sessionForSlip(jdbc, slipId);
        if (session.isEmpty()) return Optional.empty();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.intake_id, s.submitted_json::text AS submitted, i.id_name, i.ocr_json::text AS ocr "
                        + "FROM counter_sessions s LEFT JOIN customer_id_document_intake i ON i.id = s.intake_id "
                        + "WHERE s.id = ?", session.get());
        if (rows.isEmpty()) return Optional.empty();
        Map<String, Object> row = rows.getFirst();
        Long intakeId = row.get("intake_id") instanceof Number n ? n.longValue() : null;
        String name = firstNonBlank((String) row.get("id_name"), jsonText((String) row.get("ocr"), "name"),
                jsonText((String) row.get("submitted"), "declared", "name"));
        return Optional.of(new Visit(session.get(), intakeId, name));
    }

    /** まだ誰にも付いていない今回の証件だけを先へ付ける。先に同じ面の写しが在れば付けない（上書きしない） */
    private boolean attachVisitDocument(Visit visit, Long targetCustomerId, CurrentActor actor) {
        if (visit.intakeId() == null || intakes == null || actor == null) return false;
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT side, attached_customer_id FROM customer_id_document_intake WHERE id = ?", visit.intakeId());
        if (rows.isEmpty() || rows.getFirst().get("attached_customer_id") != null) return false;
        Integer existing = jdbc.queryForObject(
                "SELECT COUNT(*) FROM customer_id_documents WHERE customer_id = ? AND side = ? AND contact_id IS NULL",
                Integer.class, targetCustomerId, rows.getFirst().get("side"));
        if (existing != null && existing > 0) return false;
        intakes.attach(targetCustomerId, null, visit.intakeId(), actor);
        return true;
    }

    // ========== 小物 ==========

    private Slip requireSlip(Long slipId) {
        Slip slip = slipMapper.selectById(slipId);
        if (slip == null) throw new ResourceNotFoundException("伝票が見つかりません: " + slipId);
        return slip;
    }

    private static final java.util.Set<String> KINDS = java.util.Set.of("CORPORATE", "SOLE_PROPRIETOR", "INDIVIDUAL");

    /**
     * 先の客の区分で控えを取り直す（Web 開単の {@code SlipService#resolveWebCustomerCategorySnapshot} と同じ順:
     * 档案の種別 ＞ 名前・登録番号からの推定）。前の客の区分を伝票に残さない —— 個人→法人の付け替えで履歴の絞り込み・税の出力が狂う。
     */
    static String categorySnapshot(String targetKind, String targetName, String invoiceRegistration) {
        String kind = targetKind == null ? "" : targetKind.trim();
        if (KINDS.contains(kind)) return kind;
        return CustomerCategoryResolver.resolve(targetName, invoiceRegistration).category().name();
    }

    private boolean profileNameMatches(String profileJson, String targetName) {
        if (profileJson == null || profileJson.isBlank()) return false;
        List<String> names = new ArrayList<>();
        try {
            JsonNode node = objectMapper.readTree(profileJson);
            node.findValues("name").forEach(v -> { if (v.isTextual()) names.add(v.asText()); });
        } catch (Exception e) {
            return false;
        }
        String key = normalizeName(targetName);
        return !names.isEmpty() && names.stream().allMatch(n -> normalizeName(n).equals(key));
    }

    private String jsonText(String json, String... path) {
        if (json == null || json.isBlank()) return null;
        try {
            JsonNode node = objectMapper.readTree(json);
            for (String p : path) node = node.path(p);
            return node.isTextual() && !node.asText().isBlank() ? node.asText().trim() : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) if (v != null && !v.isBlank()) return v.trim();
        return null;
    }
}
