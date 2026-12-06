package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.SlipDraft;
import com.scrapmetalrecycling.mapper.SlipDraftMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 伝票の下書き（V18）。
 *
 * <p><b>このサービスは何も検証しない。</b> 車号だけ、品名だけ、空でも受け取る。
 * 「情報が揃うまで保存できない」という制約を無くすことが目的だからである。</p>
 *
 * <p>そして<b>何の副作用も持たない</b>。品目マスタを作らず、顧客統計を動かさず、
 * 在庫も売掛金も出荷番号も採番も触らない。それらは確定して slips になる瞬間に
 * {@code SlipService.createInternal} が一手に行う（V17 までに整えた
 * 「検証 → 採番 → insert」の順序をそのまま再利用する）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
@Transactional
public class SlipDraftService {

    private final SlipDraftMapper draftMapper;

    /** 一覧の上限。タブは実運用で数枚〜十数枚 */
    private static final int LIST_LIMIT = 100;
    /** 全員の待ちの上限。1 日に数件の想定で、昨日から残っている分を含めても届かない */
    private static final int PENDING_LIMIT = 200;
    static final String KIND_MANUAL = "MANUAL";
    static final String KIND_AUTO = "AUTO";

    /** サーバー側下書きの保持日数。前端 localStorage の 24h より長く持たせる */
    @Value("${app.slip-draft.retention-days:30}")
    private int retentionDays;

    /** 黙って取った控え（V179 AUTO）の保持日数。捨てたタブの控えが一覧に溜まらないよう短く持つ */
    @Value("${app.slip-draft.auto-retention-days:7}")
    private int autoRetentionDays;

    /** 取りやめた待ちの保持日数（誰がいつ取りやめたかの記録・大王 2026-10-24 ②） */
    @Value("${app.slip-draft.cancelled-retention-days:90}")
    private int cancelledRetentionDays;

    @Transactional(readOnly = true)
    public List<SlipDraft> listMine(Long operatorId) {
        if (operatorId == null) return List.of();
        return draftMapper.findByOperator(operatorId, LIST_LIMIT);
    }

    /** 全員の「第 N 回待ち」（V179）。誰の物でも見える */
    @Transactional(readOnly = true)
    public List<SlipDraft> listPending() {
        return draftMapper.findPending(PENDING_LIMIT);
    }

    /**
     * 待ちの今の態。{@code state} は GONE（行が無い）／FINALIZED（伝票になった・誰が・いつ・何番）／
     * CANCELLED／PENDING／NOT_PENDING
     */
    public record WaitState(String state, String holderToken, String holderName,
                            String finalizedByName, LocalDateTime finalizedAt, Integer finalizedSlipNo) {
        static WaitState of(String state) { return new WaitState(state, null, null, null, null, null); }
    }

    /**
     * 待ちの今の態（V179）。誰の物でも見える（全員の一覧と同じ）。<b>行が無くても 404 にしない</b>。
     * 別の PC が続けて入れて伝票にすると行は消える —— 元のタブは一覧から消えたことしか分からないので、
     * ここで GONE と取りやめを見分けて、元のタブを読み取り専用にする（二重に印刷させない）。
     */
    @Transactional(readOnly = true)
    public WaitState waitState(Long id) {
        SlipDraft d = draftMapper.selectById(id);
        if (d == null) return WaitState.of("GONE");
        if (d.getFinalizedAt() != null) {
            return new WaitState("FINALIZED", null, null, d.getFinalizedByName(), d.getFinalizedAt(), d.getFinalizedSlipNo());
        }
        if (d.getCancelledAt() != null) return WaitState.of("CANCELLED");
        return new WaitState(d.getPendingRound() != null ? "PENDING" : "NOT_PENDING", d.getHolderToken(), d.getHolderName(),
                null, null, null);
    }

    @Transactional(readOnly = true)
    public SlipDraft get(Long id, Long operatorId) {
        SlipDraft d = draftMapper.selectById(id);
        if (d == null || d.getCancelledAt() != null) throw new ResourceNotFoundException("下書きが見つかりません: " + id);
        if (d.getFinalizedAt() != null) throw new DraftFinalizedException(d);
        assertOwner(d, operatorId);
        return d;
    }

    /**
     * 新規保存。検証は一切しない。
     * 一覧用の非正規化列（車号・顧客名・件数・金額）は呼び出し側が詰めた値をそのまま使う
     * — 下書きの中身は未確定なので、ここで計算し直しても意味がない。
     * 待ち・取りやめの列は送られてきても使わない（待ちにするのは {@link #markWaiting} だけ）。
     */
    public SlipDraft create(SlipDraft draft, Long operatorId, String operatorName) {
        LocalDateTime now = LocalDateTime.now();
        boolean auto = KIND_AUTO.equals(draft.getKind());
        Long autoOf = auto ? draft.getAutoOfDraftId() : null;
        if (autoOf != null) {
            // 人の保存が既に伝票になった後に、そのタブの控えを作り直させない（一覧から開き直すと 2 枚目の伝票になる）
            SlipDraft parent = draftMapper.selectById(autoOf);
            if (parent != null && parent.getFinalizedAt() != null) throw new DraftFinalizedException(parent);
            if (parent != null) assertHolder(parent, draft.getHolderToken());
        }
        SlipDraft row = SlipDraft.builder()
                .operatorId(operatorId)
                .operatorName(operatorName)
                .plateNo(draft.getPlateNo())
                .plateDetail(draft.getPlateDetail())
                .customerName(draft.getCustomerName())
                .itemCount(draft.getItemCount() != null ? draft.getItemCount() : 0)
                .totalAmount(draft.getTotalAmount())
                .payloadJson(draft.getPayloadJson())
                .kind(auto ? KIND_AUTO : KIND_MANUAL)
                .autoOfDraftId(autoOf)
                .holderToken(blankToNull(draft.getHolderToken()))
                .holderName(operatorName)
                .holderSeenAt(now)
                // DB DEFAULT 0 に任せると、返す entity の version が null のままになり、
                // 前端が次の更新で version を送れず楽観ロックが効かなくなる。明示的に 0 を入れる。
                .version(0)
                .createdAt(now)
                .updatedAt(now)
                .build();
        draftMapper.insert(row);
        return row;
    }

    /**
     * 上書き保存。
     * 楽観ロック: version を送ってきた場合のみ競合を検知する（送らない古い前端は従来どおり後勝ち）。
     * 待ちの伝票は、別の PC が「続けて入れる」で取った後なら元のタブからは書けない（{@link DraftMovedException}）。
     */
    public SlipDraft update(Long id, SlipDraft incoming, Long operatorId) {
        return update(id, incoming, operatorId, null);
    }

    public SlipDraft update(Long id, SlipDraft incoming, Long operatorId, String operatorName) {
        SlipDraft existing = draftMapper.selectById(id);
        // 取りやめた待ちは無い物として扱う（前端は 404 で新しい下書きとして採り直す＝打った内容は失わない）
        if (existing == null || existing.getCancelledAt() != null) {
            throw new ResourceNotFoundException("下書きが見つかりません: " + id);
        }
        // 伝票になった後は誰も書けない（別の PC の古いタブ・開き直した控え）
        if (existing.getFinalizedAt() != null) throw new DraftFinalizedException(existing);
        assertHolder(existing, incoming.getHolderToken());
        assertOwner(existing, operatorId);
        // 人の保存（MANUAL）を自動の控えで上書きしない（総司令 10-24 ③）—— 控えはそのタブ自身の AUTO 行へ取る
        if (KIND_MANUAL.equals(existing.getKind()) && KIND_AUTO.equals(incoming.getKind())) {
            throw new ManualDraftKeptException();
        }

        if (incoming.getVersion() != null && !incoming.getVersion().equals(existing.getVersion())) {
            throw new IllegalStateException(
                    "この下書きは他の端末で更新されています。画面を再読み込みしてください。");
        }

        LocalDateTime now = LocalDateTime.now();
        existing.setPlateNo(incoming.getPlateNo());
        existing.setPlateDetail(incoming.getPlateDetail());
        existing.setCustomerName(incoming.getCustomerName());
        existing.setItemCount(incoming.getItemCount() != null ? incoming.getItemCount() : 0);
        existing.setTotalAmount(incoming.getTotalAmount());
        existing.setPayloadJson(incoming.getPayloadJson());
        // 一度人が保存した下書きは、自動の控えに格下げしない（AUTO の上書きは上で断っている）
        if (!KIND_MANUAL.equals(existing.getKind())) {
            boolean auto = KIND_AUTO.equals(incoming.getKind());
            existing.setKind(auto ? KIND_AUTO : KIND_MANUAL);
            // 控えの行を人が保存した → この行が人の保存になる（親との紐は外す）
            if (!auto) existing.setAutoOfDraftId(null);
        }
        String token = blankToNull(incoming.getHolderToken());
        if (token != null) {
            existing.setHolderToken(token);
            if (operatorName != null) existing.setHolderName(operatorName);
            existing.setHolderSeenAt(now);
        }
        existing.setUpdatedAt(now);

        if (draftMapper.updateById(existing) == 0) {
            throw new IllegalStateException(
                    "この下書きは他の端末で更新されています。画面を再読み込みしてください。");
        }
        return existing;
    }

    /**
     * 「⏸ 第 N 回待ち」（V179・大王 2026-10-24）。内容を保存してから待ちの印を付ける。
     * 下書きがまだ無ければ作る。待ちにした時点で全員の一覧と車号の知らせに出る。
     *
     * @param pendingRound 次に量る回（2 = 第2回待ち）。前端がタブの回数から出す
     */
    public SlipDraft markWaiting(SlipDraft body, int pendingRound, Long operatorId, String operatorName) {
        if (pendingRound < 2 || pendingRound > 99) {
            throw new IllegalArgumentException("待ちの回数が不正です: " + pendingRound);
        }
        String token = blankToNull(body.getHolderToken());
        if (token == null) throw new IllegalArgumentException("holderToken が必要です");
        // 人が押した保存なので MANUAL（自動の控えの掃除で消えない）
        body.setKind(KIND_MANUAL);
        SlipDraft saved = body.getId() == null
                ? create(body, operatorId, operatorName)
                : update(body.getId(), body, operatorId, operatorName);
        LocalDateTime now = LocalDateTime.now();
        if (draftMapper.markPending(saved.getId(), saved.getVersion(), pendingRound, now, operatorName, token) == 0) {
            throw new IllegalStateException(
                    "この下書きは他の端末で更新されています。画面を再読み込みしてください。");
        }
        return draftMapper.selectById(saved.getId());
    }

    /**
     * 「続けて入れる」（V179）。誰の待ちでも取れる（全員に見える・客は戻って来た PC で精算する）。
     * 取った後は、元のタブの保存・控えが {@link DraftMovedException} で止まる。
     */
    public SlipDraft take(Long id, String holderToken, Long operatorId, String operatorName) {
        String token = blankToNull(holderToken);
        if (token == null) throw new IllegalArgumentException("holderToken が必要です");
        if (draftMapper.take(id, operatorId, operatorName, token, LocalDateTime.now()) == 0) {
            SlipDraft d = draftMapper.selectById(id);
            if (d != null && d.getFinalizedAt() != null) throw new DraftFinalizedException(d);
            if (d == null || d.getCancelledAt() != null) {
                throw new ResourceNotFoundException("この待ちは取りやめられたか、もう伝票になりました: " + id);
            }
            throw new IllegalStateException("この下書きは待ちではありません。");
        }
        // 元のタブの自動の控えは片付ける（一覧から開き直すと、取った PC の続きと別に 2 枚目の伝票になる）
        draftMapper.deleteAutoOf(id);
        return draftMapper.selectById(id);
    }

    /**
     * 「取りやめ」（V179）。誰でも押せる（大王 2026-10-24 ②）が、行は消さず誰がいつ押したかを残す。
     * 既に取りやめ済み・既に伝票になって消えた物は成功扱い（二人が同時に押しても片方を失敗にしない）。
     */
    public void cancelPending(Long id, Long operatorId, String operatorName) {
        if (draftMapper.cancelPending(id, LocalDateTime.now(), operatorId, operatorName) > 0) {
            log.info("第2回待ちを取りやめました: 下書き {}（操作 {} / {}）", id, operatorId, operatorName);
            return;
        }
        SlipDraft d = draftMapper.selectById(id);
        if (d == null || d.getCancelledAt() != null) return;
        if (d.getFinalizedAt() != null) throw new DraftFinalizedException(d);
        throw new IllegalStateException("この下書きは待ちではありません。");
    }

    /**
     * 破棄。確定して伝票になったときも前端はこの経路を呼ぶ —— 伝票になった印のある行は消さずに残す
     * （別の PC の古いタブへ「誰が何時に伝票にしたか」を言うため・掃除で 90 日後に消える）。
     */
    public void delete(Long id, Long operatorId) {
        SlipDraft d = draftMapper.selectById(id);
        if (d == null) return;             // 冪等: 既に無いなら成功扱い
        if (d.getFinalizedAt() != null) return;
        assertOwner(d, operatorId);
        draftMapper.deleteAutoOf(id);
        draftMapper.deleteById(id);
    }

    /**
     * 伝票を作る前の確かめ（総司令 10-24・A 審査 #1088 ②）。{@code SlipService} の作成と同じ取引で、
     * 元の下書きを錠で押さえて読む。伝票になった物・別の PC が取った待ちは断る —— 前端の読み取り専用だけに頼らない
     * （古いタブが輪詢の前に印刷を押しても、同じ 1 回目の 2 枚目の伝票を作らせない）。
     * 下書きが無い・取りやめた物は通す（打った内容で伝票にしてよい・宁可错了也不能挡营业）。
     */
    public void assertCanBecomeSlip(Long draftId, String holderToken) {
        if (draftId == null) return;
        SlipDraft d = draftMapper.selectForUpdate(draftId);
        if (d == null || d.getCancelledAt() != null) return;
        if (d.getFinalizedAt() != null) throw new DraftFinalizedException(d);
        assertHolder(d, holderToken);
    }

    /** 伝票になった印を付け、そのタブの自動の控えを片付ける（{@link #assertCanBecomeSlip} と同じ取引で） */
    public void markBecameSlip(Long draftId, Long slipId, Integer slipNo, String byName) {
        if (draftId == null) return;
        SlipDraft d = draftMapper.selectById(draftId);
        if (d == null || d.getCancelledAt() != null) return;
        draftMapper.markFinalized(draftId, LocalDateTime.now(), byName, slipId, slipNo);
        draftMapper.deleteAutoOf(draftId);
        // 控えの行から伝票にした → 親の人の保存も同じ伝票になった（開き直して 2 枚目を作らせない）
        if (d.getAutoOfDraftId() != null) {
            draftMapper.markFinalized(d.getAutoOfDraftId(), LocalDateTime.now(), byName, slipId, slipNo);
        }
    }

    /**
     * 期限切れ掃除。
     * 下書きは放置されると単調増加するのに、現状 slips 側には掃除の概念が無い。
     * 別テーブルにしたことで、この 1 本で完結する。
     * <b>待ち（取りやめでない）は何日経っても消さない</b>（大王 2026-10-24「当天没回来不自动删」）。
     */
    @Scheduled(cron = "${app.slip-draft.cleanup-cron:0 30 3 * * *}", zone = "Asia/Tokyo")
    public void cleanupExpired() {
        try {
            LocalDateTime now = LocalDateTime.now();
            int n = draftMapper.deleteExpired(now.minusDays(retentionDays), now.minusDays(autoRetentionDays),
                    now.minusDays(cancelledRetentionDays));
            if (n == 0) return;
            log.info("期限切れの伝票下書きを削除しました: {} 件（下書き {} 日・自動の控え {} 日・取りやめ {} 日）",
                    n, retentionDays, autoRetentionDays, cancelledRetentionDays);
        } catch (Exception e) {
            // 掃除の失敗でスケジューラを落とさない
            log.warn("伝票下書きの掃除に失敗しました: {}", e.getMessage());
        }
    }

    /** 下書きは個人の書きかけ。他人のものは触らせない */
    private void assertOwner(SlipDraft d, Long operatorId) {
        if (d.getOperatorId() != null && operatorId != null && !d.getOperatorId().equals(operatorId)) {
            throw new IllegalStateException("他の担当者の下書きは操作できません。");
        }
    }

    /**
     * 待ちの伝票を別の PC が「続けて入れる」で取った後、元のタブの書き込みを止める（二重に打たない）。
     * 持ち主の確認より先に見る —— 取った人へ持ち主も移るので、先に持ち主を見ると「他の担当者」と出て理由が読めない。
     * token を送らない古い前端は従来どおり通す。
     */
    private void assertHolder(SlipDraft d, String incomingToken) {
        String token = blankToNull(incomingToken);
        if (d.getPendingRound() == null || d.getHolderToken() == null || token == null) return;
        if (!d.getHolderToken().equals(token)) throw new DraftMovedException(d.getHolderName());
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    /** 待ちの伝票が別の PC へ移った（V179）。前端は code を見てタブを読み取り専用にする */
    public static class DraftMovedException extends RuntimeException {
        public static final String CODE = "SLIP_DRAFT_MOVED";
        private final String holderName;

        public DraftMovedException(String holderName) {
            super("この伝票は別の PC へ移りました" + (holderName != null ? "（" + holderName + "）" : "") + "。");
            this.holderName = holderName;
        }

        public String getHolderName() { return holderName; }
    }

    /** 待ちの伝票は既に伝票になった（誰が・いつ・何番）。前端は code を見てタブを読み取り専用にする */
    public static class DraftFinalizedException extends RuntimeException {
        public static final String CODE = "SLIP_DRAFT_FINALIZED";
        private final String finalizedByName;
        private final LocalDateTime finalizedAt;
        private final Integer finalizedSlipNo;

        public DraftFinalizedException(SlipDraft d) {
            super("この伝票は別の PC で伝票になりました"
                    + (d.getFinalizedSlipNo() != null ? "（No." + d.getFinalizedSlipNo() + "）" : "") + "。");
            this.finalizedByName = d.getFinalizedByName();
            this.finalizedAt = d.getFinalizedAt();
            this.finalizedSlipNo = d.getFinalizedSlipNo();
        }

        public String getFinalizedByName() { return finalizedByName; }
        public LocalDateTime getFinalizedAt() { return finalizedAt; }
        public Integer getFinalizedSlipNo() { return finalizedSlipNo; }
    }

    /** 人の保存（MANUAL）を自動の控え（AUTO）で上書きしようとした。前端は控えを別の行へ取り直す */
    public static class ManualDraftKeptException extends RuntimeException {
        public static final String CODE = "SLIP_DRAFT_MANUAL_KEPT";

        public ManualDraftKeptException() {
            super("人が保存した下書きは自動の控えで上書きしません。");
        }
    }
}
