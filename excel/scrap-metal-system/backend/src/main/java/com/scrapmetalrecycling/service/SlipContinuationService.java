package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.util.SlipContinuationPlan;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 7 行を超えた取引の<b>続き伝票の束</b>（V124・BOARD #34・2026-09-26）—— 束の読み書きはここだけ。
 *
 * <p>客は 1 回の受付で 1 回だけ署名し、後端が行数から伝票を何枚かに分ける（切り方は
 * {@link SlipContinuationPlan}）。2 枚目以降は {@code slips.continuation_of_slip_id} に<b>1 枚目</b>の id を持つ。</p>
 *
 * <p>🔴 <b>金額は 1 枚ずつ</b>（端数は各枚で丸める・尾差は受け入れる。0 の 09-26 裁定）。
 * 束の合計は後端が算出した各枚の {@code total_amount} を足すだけで、ここでも画面でも計算し直さない。</p>
 */
@Service
@RequiredArgsConstructor
public class SlipContinuationService {

    /** 行数の問い合わせの上限（1 取引でこれを超えるのは打ち間違い） */
    static final int MAX_PLAN_ROWS = 200;

    private final JdbcTemplate jdbc;

    /** 束の 1 枚。{@code seq} は作廃を除いた 1 始まりの順（紙の「1/2」） */
    public record GroupSlip(long id, int slipNo, int seq, int itemCount, BigDecimal totalAmount, String status) {}

    /** 束。作廃の伝票は入れない（行を減らして作廃した余りの 1 枚が「2/2」に数えられないように） */
    public record Group(long rootSlipId, List<GroupSlip> slips, BigDecimal groupTotal) {
        public int count() { return slips.size(); }
    }

    /** 分け方（開単頁の分隔線と内場が同じものを見る） */
    public List<Integer> plan(int rows) {
        if (rows < 1 || rows > MAX_PLAN_ROWS) {
            throw new IllegalArgumentException("行数は 1〜" + MAX_PLAN_ROWS + " で指定してください");
        }
        return SlipContinuationPlan.split(rows);
    }

    /**
     * 続きとして作る伝票の 1 枚目を確かめ、<b>1 枚目の id</b> を返す（建票の検証）。
     *
     * <p>2 枚目を指されても 1 枚目へ寄せる —— 束は常に 1 枚目を指す（1 本の WHERE で引くため）。</p>
     *
     * @throws IllegalArgumentException 1 枚目が無い・作廃・顧客か種別が違う
     */
    @Transactional(readOnly = true)
    public long resolveRoot(long continuationOf, Long customerId, String slipType) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, continuation_of_slip_id, customer_id, slip_type, status FROM slips WHERE id = ?",
                continuationOf);
        if (rows.isEmpty()) throw new IllegalArgumentException("続きの元の伝票が見つかりません");
        Map<String, Object> head = rows.getFirst();
        Object rootRef = head.get("continuation_of_slip_id");
        if (rootRef != null) {
            rows = jdbc.queryForList(
                    "SELECT id, continuation_of_slip_id, customer_id, slip_type, status FROM slips WHERE id = ?",
                    ((Number) rootRef).longValue());
            if (rows.isEmpty()) throw new IllegalArgumentException("続きの元の伝票が見つかりません");
            head = rows.getFirst();
        }
        if ("VOID".equals(head.get("status"))) {
            throw new IllegalArgumentException("作廃された伝票の続きは作れません");
        }
        Long headCustomer = head.get("customer_id") == null ? null : ((Number) head.get("customer_id")).longValue();
        // 🔴 1 回の署名は 1 人の客のもの。別の客・顧客未定の伝票を同じ束に入れない
        if (headCustomer == null || !headCustomer.equals(customerId)) {
            throw new IllegalArgumentException("続きの伝票は 1 枚目と同じお客様でしか作れません");
        }
        if (!Objects.equals(head.get("slip_type"), slipType)) {
            throw new IllegalArgumentException("続きの伝票は 1 枚目と同じ種別（仕入/販売）でしか作れません");
        }
        return ((Number) head.get("id")).longValue();
    }

    /** 紙に刷る「n/N」と「続き No.」。{@code continuationOfSlipNo} は 2 枚目以降だけ（1 枚目は null） */
    public record Sheet(int sheetNo, int sheetCount, Integer continuationOfSlipNo, BigDecimal groupTotal) {
        public boolean isLast() { return sheetNo == sheetCount; }
    }

    /** 束が 2 枚以上のときだけ値が入る（1 枚だけの伝票は紙に何も足さない） */
    @Transactional(readOnly = true)
    public java.util.Optional<Sheet> sheetOf(long slipId) {
        Group g = groupOf(slipId);
        if (g.slips().size() <= 1) return java.util.Optional.empty();
        Integer rootNo = null;
        Integer seq = null;
        for (GroupSlip s : g.slips()) {
            if (s.id() == slipId) seq = s.seq();
            if (s.id() == g.rootSlipId() && s.id() != slipId) rootNo = s.slipNo();
        }
        // 作廃済みの枚は束に入らない（紙にもしない —— assertPrintable が先に止める）
        if (seq == null) return java.util.Optional.empty();
        return java.util.Optional.of(new Sheet(seq, g.slips().size(), rootNo, g.groupTotal()));
    }

    /** その伝票が属する束（続きの無い伝票は 1 枚だけの束）。 */
    @Transactional(readOnly = true)
    public Group groupOf(long slipId) {
        List<Map<String, Object>> self = jdbc.queryForList(
                "SELECT id, continuation_of_slip_id FROM slips WHERE id = ?", slipId);
        if (self.isEmpty()) throw new ResourceNotFoundException("伝票が見つかりません: " + slipId);
        Object ref = self.getFirst().get("continuation_of_slip_id");
        long root = ref == null ? slipId : ((Number) ref).longValue();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.id, s.slip_no, s.total_amount, s.status, "
                        + "  (SELECT COUNT(*) FROM slip_items i WHERE i.slip_id = s.id) AS item_count "
                        + "FROM slips s "
                        + "WHERE (s.id = ? OR s.continuation_of_slip_id = ?) AND s.status <> 'VOID' "
                        + "ORDER BY (s.id = ?) DESC, s.slip_no, s.id",
                root, root, root);
        List<GroupSlip> slips = new ArrayList<>(rows.size());
        BigDecimal total = BigDecimal.ZERO;
        for (Map<String, Object> r : rows) {
            BigDecimal amount = r.get("total_amount") == null ? BigDecimal.ZERO : (BigDecimal) r.get("total_amount");
            slips.add(new GroupSlip(((Number) r.get("id")).longValue(), ((Number) r.get("slip_no")).intValue(),
                    slips.size() + 1, ((Number) r.get("item_count")).intValue(), amount, (String) r.get("status")));
            total = total.add(amount);
        }
        return new Group(root, List.copyOf(slips), total);
    }

    // ====================== 拆単の束（V138） ======================

    /** 拆単の束の 1 枚。{@code seq} は作廃を除いた保存順（承担者＝先頭） */
    public record SplitSlip(long id, int slipNo, int seq, BigDecimal totalAmount, String status) {}

    /**
     * 拆単の束。作廃は入れない。{@code stampCarrierSlipId} は印紙 ¥200 の提示を引き受ける伝票＝束内の未作廃で最初に
     * 保存された 1 枚（状態でなく関数: 作廃されると次の最古へ自然に移る）。{@code groupTotal} は各枚の total_amount の和。
     */
    public record SplitBundle(java.util.UUID key, Long customerId, String slipType, List<SplitSlip> slips,
                              BigDecimal groupTotal, Long stampCarrierSlipId) {}

    /** 建単時の束の解決結果。{@code joined}＝別のお客様の標签が同じ客で保存されたため元の束へ自動で入った */
    public record SplitKeyResolution(java.util.UUID key, boolean joined) {}

    /**
     * 建単の拆単の検証（採番の前）。
     * <ul>
     *   <li>鍵なし・元の鍵なし → 普通の伝票（鍵なし）</li>
     *   <li>🔴 鍵を持つなら顧客が決まっていること（散客は束にできない）・{@code continuationOfSlipId} とは併用しない</li>
     *   <li>鍵の束に未作廃の成員がいれば、顧客・種別が同じでなければ拒否。成員が全員作廃なら旧い束は復活せず、新しい束として始まる</li>
     *   <li>元の鍵だけ（別のお客様の標签）→ 顧客・種別が元の束と同じなら自動で入束（joined）、違えば独立</li>
     * </ul>
     */
    @Transactional(readOnly = true)
    public SplitKeyResolution resolveSplitKey(java.util.UUID key, java.util.UUID originKey, Long continuationOf,
                                              Long customerId, String slipType) {
        if (key == null && originKey == null) return new SplitKeyResolution(null, false);
        if (continuationOf != null && key != null) {
            throw new IllegalArgumentException("分けた伝票と続きの伝票は同時に指定できません");
        }
        if (key != null) {
            if (customerId == null) throw new IllegalArgumentException("伝票を分けるには、先にお客様を選んでください");
            assertSameCustomerAndType(key, customerId, slipType);
            return new SplitKeyResolution(key, false);
        }
        // 元の鍵だけ: 別のお客様として開いた標签
        if (customerId == null || continuationOf != null) return new SplitKeyResolution(null, false);
        List<Map<String, Object>> members = splitMembers(originKey);
        if (members.isEmpty()) return new SplitKeyResolution(null, false);
        Map<String, Object> head = members.getFirst();
        Long headCustomer = head.get("customer_id") == null ? null : ((Number) head.get("customer_id")).longValue();
        boolean same = customerId.equals(headCustomer) && Objects.equals(head.get("slip_type"), slipType);
        return same ? new SplitKeyResolution(originKey, true) : new SplitKeyResolution(null, false);
    }

    private void assertSameCustomerAndType(java.util.UUID key, Long customerId, String slipType) {
        List<Map<String, Object>> members = splitMembers(key);
        if (members.isEmpty()) return;
        Map<String, Object> head = members.getFirst();
        Long headCustomer = head.get("customer_id") == null ? null : ((Number) head.get("customer_id")).longValue();
        if (!customerId.equals(headCustomer)) {
            throw new IllegalArgumentException("分けた伝票は同じお客様でしか束にできません");
        }
        if (!Objects.equals(head.get("slip_type"), slipType)) {
            throw new IllegalArgumentException("分けた伝票は同じ種別（仕入/販売）でしか束にできません");
        }
    }

    private List<Map<String, Object>> splitMembers(java.util.UUID key) {
        return jdbc.queryForList(
                "SELECT id, slip_no, customer_id, slip_type, total_amount, status FROM slips "
                        + "WHERE split_group_key = ? AND COALESCE(status,'SAVED') <> 'VOID' ORDER BY created_at, id",
                key);
    }

    /** その伝票の拆単の束（鍵が無い伝票・成員が全員作廃なら空）。 */
    @Transactional(readOnly = true)
    public java.util.Optional<SplitBundle> splitBundleOf(long slipId) {
        List<Map<String, Object>> self = jdbc.queryForList("SELECT split_group_key FROM slips WHERE id = ?", slipId);
        if (self.isEmpty()) throw new ResourceNotFoundException("伝票が見つかりません: " + slipId);
        Object keyRef = self.getFirst().get("split_group_key");
        if (keyRef == null) return java.util.Optional.empty();
        return splitBundleByKey(keyRef instanceof java.util.UUID u ? u : java.util.UUID.fromString(keyRef.toString()));
    }

    /** 鍵から束（新しい未保存の標签が、既に保存された兄弟の合計を知るのに使う）。 */
    @Transactional(readOnly = true)
    public java.util.Optional<SplitBundle> splitBundleByKey(java.util.UUID key) {
        List<Map<String, Object>> rows = splitMembers(key);
        if (rows.isEmpty()) return java.util.Optional.empty();
        List<SplitSlip> slips = new ArrayList<>(rows.size());
        BigDecimal total = BigDecimal.ZERO;
        for (Map<String, Object> r : rows) {
            BigDecimal amount = r.get("total_amount") == null ? BigDecimal.ZERO : (BigDecimal) r.get("total_amount");
            slips.add(new SplitSlip(((Number) r.get("id")).longValue(), ((Number) r.get("slip_no")).intValue(),
                    slips.size() + 1, amount, (String) r.get("status")));
            total = total.add(amount);
        }
        Map<String, Object> head = rows.getFirst();
        Long customerId = head.get("customer_id") == null ? null : ((Number) head.get("customer_id")).longValue();
        return java.util.Optional.of(new SplitBundle(key, customerId, (String) head.get("slip_type"),
                List.copyOf(slips), total, slips.getFirst().id()));
    }
}
