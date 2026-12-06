package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CorporateContactDecision;
import com.scrapmetalrecycling.util.CorporateContactDecision.Action;
import com.scrapmetalrecycling.util.CorporateContactDecision.Existing;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

/**
 * 法人の取引に「今日は誰が来たか」を残す（便5）。
 *
 * <h2>🔴 これが無いと記録が一度も起きない</h2>
 *
 * <p>表（{@code customer_contacts}）も画面も 2026-08 から在る。判断の純関数も在る。
 * <b>足りないのは「隣へ渡す 1 ホップ」だけ</b> —— この仓库が繰り返している形で、
 * 例外も出ずテストも落ちず、機能だけが一度も起きない。
 * 実測: 本番の名簿は <b>0 行</b>、最も来る法人は直近 1 年で <b>312 回</b>来ている。</p>
 *
 * <h2>掛ける場所は「伝票が決まった瞬間」</h2>
 *
 * <p>{@code attachSlip} —— この接客で「誰と取引したか」が動かなくなる時点。
 * 受付の開始時ではない（新しいお客様はまだ存在しない）し、署名の時でもない
 * （署名は明細より前に済むので、伝票がまだ無い）。</p>
 *
 * <h2>失敗してもカウンターを止めない</h2>
 *
 * <p>名簿への記録は<b>取引の付帯物</b>。ここで例外を投げると伝票が保存できなくなる
 * —— 合規のための記録が、合規以前に商売を止めてしまう（§0.0 冗余原則）。
 * 落ちたら警告を残し、伝票側は通す。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class CorporateContactRecorder {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;

    /**
     * この受付の証件で読めた人を、法人の担当者名簿へ残す。
     *
     * @return 何をしたか（画面に出して操作員に見せる）
     */
    /**
     * 🔴 <b>{@code REQUIRES_NEW} でなければ「失敗しても止めない」が成立しない</b>（2026-09-20 実 DB で判明）。
     *
     * <p>既定の {@code REQUIRED} だと呼び出し元（{@code attachSlip}）と同じトランザクションに
     * 乗るので、ここで例外が出た時点で<b>そのトランザクションが rollback-only になる</b>。
     * 下で catch しても手遅れで、外側が commit しようとした瞬間に
     * {@code UnexpectedRollbackException} が飛び、<b>伝票の結び付けごと巻き戻る</b> ——
     * 「記録の失敗で商売を止めない」と書いたのに、実際は止めていた。</p>
     *
     * <p>別のトランザクションに切り出せば、ここが落ちても呼び出し元は無傷で commit できる。
     * 字面では絶対に見えない種類の欠陥で、実 DB を通して初めて出た。</p>
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public CorporateContactDecision.Decision recordIfCorporate(UUID sessionId) {
        try {
            return record(sessionId);
        } catch (RuntimeException e) {
            // 🔴 伝票を止めない。記録の失敗で商売が止まるほうが害が大きい
            log.warn("担当者名簿への記録に失敗した（伝票は通す）: session={}", sessionId, e);
            return new CorporateContactDecision.Decision(
                    Action.NO_IDENTITY, null, List.of(), "記録に失敗した: " + e.getMessage());
        }
    }

    private CorporateContactDecision.Decision record(UUID sessionId) {
        // この受付の顧客と、証件から読めた氏名・生年月日
        List<Ctx> ctx = jdbc.query("""
                SELECT s.customer_id, c.name AS customer_name, c.customer_kind,
                       c.invoice_registration,
                       d.id_name, d.id_birth_date
                FROM counter_sessions s
                JOIN customers c ON c.id = s.customer_id
                LEFT JOIN customer_id_documents d
                       ON d.customer_id = c.id AND d.contact_id IS NULL AND d.side = 'FRONT'
                WHERE s.id = ?
                """, (rs, n) -> new Ctx(
                        rs.getLong("customer_id"),
                        rs.getString("customer_name"),
                        rs.getString("customer_kind"),
                        rs.getString("invoice_registration"),
                        rs.getString("id_name"),
                        rs.getObject("id_birth_date", LocalDate.class)),
                sessionId);
        if (ctx.isEmpty()) {
            return new CorporateContactDecision.Decision(
                    Action.NOT_CORPORATE, null, List.of(), "顧客がまだ決まっていない受付");
        }
        Ctx c = ctx.get(0);
        boolean corporate = isCorporate(c);

        List<Existing> roster = corporate ? jdbc.query(
                "SELECT id, name, birth_date FROM customer_contacts WHERE customer_id = ? AND merged_into_contact_id IS NULL ORDER BY id",
                (rs, n) -> new Existing(rs.getLong("id"), rs.getString("name"),
                        rs.getObject("birth_date", LocalDate.class)),
                c.customerId()) : List.of();

        var decision = CorporateContactDecision.decide(corporate, c.idName(), c.idBirthDate(), roster);

        if (decision.action() == Action.CREATE) {
            LocalDateTime now = LocalDateTime.now(JST);   // DB 既定に頼らない（本番 RDS は UTC）
            jdbc.update("""
                    INSERT INTO customer_contacts
                      (customer_id, name, birth_date, is_primary, created_at, updated_at)
                    VALUES (?, ?, ?, false, ?, ?)
                    """, c.customerId(), c.idName().trim(), c.idBirthDate(), now, now);
            log.info("法人の担当者を名簿へ追加した: customer={} name(長さ{})",
                    c.customerId(), c.idName().trim().length());   // 氏名そのものはログに書かない
        }
        return decision;
    }

    /**
     * 法人かどうか。
     *
     * <p>顧客区分が入っていればそれを信じ、空なら名称と登録番号から推定する
     * （既存の {@link CustomerCategoryResolver} を使う ―― 判定を 2 つ目に増やさない）。</p>
     */
    private boolean isCorporate(Ctx c) {
        // 🔴 実在する顧客区分は CHECK 制約が決めている 3 つだけ: CORPORATE / SOLE_PROPRIETOR / INDIVIDUAL
        //    （実 DB で確認・2026-09-20）。本番は全 9,017 人が NULL なので、実際にはほぼ推定へ落ちる。
        //    個人事業主は「法人ではない」—— 担当者名簿は法人の運転手のための物。判定そのものは 1 か所に寄せた
        return CustomerCategoryResolver.isCorporate(c.customerKind(), c.customerName(), c.invoiceRegistrationNumber());
    }

    private record Ctx(long customerId, String customerName, String customerKind,
                       String invoiceRegistrationNumber, String idName, LocalDate idBirthDate) {
    }
}
