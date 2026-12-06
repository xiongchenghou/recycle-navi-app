package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.dto.PayableDTO;
import com.scrapmetalrecycling.entity.PurchasePayable;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.util.List;

@Mapper
public interface PurchasePayableMapper extends BaseMapper<PurchasePayable> {

    @Select("SELECT * FROM purchase_payables WHERE slip_id = #{slipId} LIMIT 1")
    PurchasePayable findBySlipId(@Param("slipId") Long slipId);

    /**
     * 一覧（伝票番号を単一JOINで同時取得 — N+1なし）。
     * remaining/overdue はサービス層で算出する。
     *
     * <p>P1: {@code slip_status} も同時に取る。一覧が伝票の状態を見ていなかったせいで、
     * 作廃済み伝票の買掛金が普通の未払と同じ顔で並んでいた。事故の本体はそこ。
     * LEFT JOIN なので「伝票が物理削除された」場合と「slips.status が NULL」の場合を
     * COALESCE では区別できない。{@code s.id IS NULL} で先に分岐して 'DELETED' を返す。</p>
     */
    @Select("""
            <script>
            SELECT p.id, p.slip_id, s.slip_no, p.customer_id, p.customer_name,
                   p.due_date, p.amount, p.paid_amount, p.status,
                   CASE WHEN s.id IS NULL THEN 'DELETED'
                        ELSE COALESCE(s.status, 'SAVED') END AS slip_status
            FROM purchase_payables p
            LEFT JOIN slips s ON s.id = p.slip_id
            <where>
                <if test="status != null and status != ''">AND p.status = #{status}</if>
                <if test="customerId != null">AND p.customer_id = #{customerId}</if>
                <if test="dueFrom != null">AND p.due_date &gt;= #{dueFrom}</if>
                <if test="dueTo != null">AND p.due_date &lt;= #{dueTo}</if>
                <!-- 後日払いは「未払い一覧」で扱う（大王 2026-09-27）。買掛金の一覧・支払には混ぜない -->
                AND (s.id IS NULL OR COALESCE(s.payment_method, 'CASH') != 'PAY_LATER')
            </where>
            ORDER BY p.due_date ASC, p.id ASC
            </script>
            """)
    List<PayableDTO> findWithSlipNo(@Param("status") String status,
                                    @Param("customerId") Long customerId,
                                    @Param("dueFrom") LocalDate dueFrom,
                                    @Param("dueTo") LocalDate dueTo);

    /**
     * 未決済（UNPAID/PARTIAL）の買掛金を支払期日の古い順に取得（自動消込・サマリー用）。
     *
     * <p>後日払い（PAY_LATER）の待ちは返さない —— 客へ現金で 1 回で払う約束で、「未払い一覧」の「支払う」だけが
     * 片付ける（大王 2026-09-27）。ここに混ぜると、同じ客の月結の支払が後日払いの待ちを先に食う。</p>
     *
     * <p>P1: 元伝票が作廃(VOID)済み・物理削除済みの行は<b>返さない</b>。返すと
     * 自動配分（期日の古い順の貪欲配分）で幽霊行が先に食い、正しく切り直した
     * 新しい伝票を払ったつもりが古い幽霊の残額に消える。サマリーの未払合計からも
     * 同じ理由で外れる（幽霊分は findDetachedOpen で別枠に出す）。</p>
     */
    @Select("""
            <script>
            SELECT p.* FROM purchase_payables p
            WHERE p.status IN ('UNPAID', 'PARTIAL')
              AND EXISTS (SELECT 1 FROM slips s
                          WHERE s.id = p.slip_id
                            AND COALESCE(s.status, 'SAVED') != 'VOID'
                            AND COALESCE(s.payment_method, 'CASH') != 'PAY_LATER')
            <if test="customerId != null">AND p.customer_id = #{customerId}</if>
            ORDER BY p.due_date ASC, p.id ASC
            </script>
            """)
    List<PurchasePayable> findOpen(@Param("customerId") Long customerId);

    /**
     * 対象月の仕入伝票のうち、まだ払い終わっていない買掛金（預検13）。
     *
     * <p>大王の指摘(2026-08-08):「仕入報告を生成するとき、未払の注文があったら
     * 必ず見つけて知らせてほしい」。何年も起きていないが、<b>起きた回に誰も思い出さない</b>
     * 種類の事故なので、生成の直前に機械が数える。</p>
     *
     * <p>口径は仕入記録CSVと揃える — 対象月の transaction_date、VOID 除外、PURCHASE のみ。
     * 作廃済みの伝票に紐づく買掛金は数えない（findOpen と同じ規則）。</p>
     */
    @Select("""
            SELECT p.* FROM purchase_payables p
            JOIN slips s ON s.id = p.slip_id
            WHERE p.status IN ('UNPAID', 'PARTIAL')
              AND COALESCE(s.status, 'SAVED') != 'VOID'
              AND COALESCE(s.slip_type, 'PURCHASE') = 'PURCHASE'
              AND COALESCE(s.is_test, FALSE) = FALSE
              AND s.transaction_date >= #{from} AND s.transaction_date < #{to}
            ORDER BY s.transaction_date ASC, p.id ASC
            """)
    List<PurchasePayable> findUnpaidInPeriod(@Param("from") java.time.LocalDateTime from,
                                             @Param("to") java.time.LocalDateTime to);

    /**
     * 出納帳の行に「その伝票は払い終わっているか」を貼るための一括取得。
     *
     * <p>大王の要望（2026-08-08）:「出納帳を見たとき、どの月結・振込がまだ結んで
     * いないのかが分かるようにしてほしい」。帳簿には現金も月結も振込も並ぶが、
     * 現金は渡した瞬間に完了、月結・振込は<b>後日払う約束</b>で、
     * 画面上は同じ顔をしていた。</p>
     *
     * <p>ここは<b>取消済み(CANCELLED)も含めて全件返す</b> — 呼び出し側が
     * 「買掛金が有るのに取消されている」を区別できるようにするため。
     * 集計ではなく行への注釈なので、状態をそのまま渡すのが正しい。</p>
     */
    @Select("""
            <script>
            SELECT * FROM purchase_payables
            WHERE slip_id IN
              <foreach item="id" collection="slipIds" open="(" separator="," close=")">#{id}</foreach>
            </script>
            """)
    List<PurchasePayable> findBySlipIds(@Param("slipIds") java.util.Collection<Long> slipIds);

    /**
     * findOpen の行ロック版（FOR UPDATE）。
     * 支払記録（recordPayment）は必ずこちらを使い、ロック取得後の残額で
     * 配分計画を検証する（並行支払による過剰消込の防止）。
     *
     * <p>P1: findOpen と同じく幽霊行を除外する。明示配分は byId マップを
     * この結果から作るので、除外するだけで「幽霊行への手動充当」も同時に塞がる
     * （存在しない扱いになり IllegalArgumentException になる）。
     * EXISTS 副問い合わせの slips は FROM 句に無いため FOR UPDATE のロック対象外。</p>
     */
    @Select("""
            <script>
            SELECT p.* FROM purchase_payables p
            WHERE p.status IN ('UNPAID', 'PARTIAL')
              AND EXISTS (SELECT 1 FROM slips s
                          WHERE s.id = p.slip_id
                            AND COALESCE(s.status, 'SAVED') != 'VOID'
                            AND COALESCE(s.payment_method, 'CASH') != 'PAY_LATER')
            <if test="customerId != null">AND p.customer_id = #{customerId}</if>
            ORDER BY p.due_date ASC, p.id ASC
            FOR UPDATE
            </script>
            """)
    List<PurchasePayable> findOpenForUpdate(@Param("customerId") Long customerId);

    /**
     * P1: 元伝票が作廃・物理削除された未決済買掛金（＝債務の根拠を失った行）。
     *
     * <p>集計から外すだけだと「消えた金」がどこにも現れない。サマリーで
     * 件数・未払残・<b>裏付けの無い支払済額</b>を出し、気づける場所を1つ作る。</p>
     */
    @Select("""
            SELECT p.* FROM purchase_payables p
            WHERE p.status IN ('UNPAID', 'PARTIAL')
              AND NOT EXISTS (SELECT 1 FROM slips s
                              WHERE s.id = p.slip_id
                                AND COALESCE(s.status, 'SAVED') != 'VOID')
            ORDER BY p.due_date ASC, p.id ASC
            """)
    List<PurchasePayable> findDetachedOpen();

    /** 行ロック付き単行取得（支払取消の逆向対象ロック用） */
    @Select("SELECT * FROM purchase_payables WHERE id = #{id} FOR UPDATE")
    PurchasePayable selectByIdForUpdate(@Param("id") Long id);
}
