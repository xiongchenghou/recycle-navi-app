package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;

/**
 * 身分証写しの監査（V74）。<b>閲覧も記録する。</b>
 *
 * <h2>極性（V22 {@code cash_audit_log} と同じ）</h2>
 * <p>{@link Propagation#REQUIRED} で<b>呼び出し元と同じトランザクション</b>に書き、
 * 失敗したら<b>例外を素通しする</b>。握り潰すと「見た記録が残っていない閲覧」が
 * 成立してしまう —— 個人情報の閲覧記録としては最悪の壊れ方で、
 * V43 で監査行が静かに消えていたのと同じ形になる。</p>
 *
 * <p>だから画像を返す経路は<b>監査を先に書いてから</b>バイトを読む。
 * 順序が逆だと、監査の INSERT が落ちた回のバイトだけが記録なしで出て行く。</p>
 */
@Service
public class CustomerIdDocumentAuditService {

    private final JdbcTemplate jdbc;

    public CustomerIdDocumentAuditService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 監査行を 1 本書く。
     *
     * @param customerId 対象の顧客
     * @param documentId 画像行（標記だけの操作では null）
     * @param side       FRONT / BACK（画像に紐づかない操作では null）
     * @param action     MARK / UNMARK / UPLOAD / SCAN / VIEW / DELETE / OCR_APPLY /
     *                   PAPER_ONLY（V76: 紙だけ出して画像は残していない）
     * @param actor      DB から引き直した今の操作員。認証が無効な開発環境では null
     * @param detail     人が読む短い説明。<b>氏名・住所・証件番号は書かない</b>
     */
    @Transactional(propagation = Propagation.REQUIRED)
    public void record(Long customerId, Long documentId, String side, String action,
                       CurrentActor actor, String detail) {
        jdbc.update("INSERT INTO customer_id_document_audit "
                        + "(customer_id, document_id, action, document_side, "
                        + " actor_operator_id, actor_login_code, actor_name, actor_role, "
                        + " detail, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                customerId,
                documentId,
                action,
                side,
                actor != null ? actor.operatorId() : null,
                actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null,
                actor != null ? actor.role() : null,
                detail,
                // DB の now() は RDS のタイムゾーン（UTC）なので使わない。アプリが JST を書く
                LocalDateTime.now());
    }

    /**
     * 顧客がまだ決まっていない操作の監査行（V77）。
     *
     * <p>{@code customer_id} は NULL で、代わりに {@code intake_id} が対象を指す。
     * 別メソッドにしてあるのは<b>取り違えを型で防ぐため</b> —— 引数の並びが同じだと
     * 預かり id を顧客 id の位置へ渡しても誰も気づかない（実在する顧客番号なので
     * 外部キーにも当たらず、まったく無関係な顧客の監査として残る）。</p>
     *
     * @param intakeId 預かり行
     * @param side     FRONT / BACK
     * @param action   INTAKE / INTAKE_VIEW / INTAKE_DELETE
     * @param detail   人が読む短い説明。<b>氏名・住所・証件番号は書かない</b>
     */
    @Transactional(propagation = Propagation.REQUIRED)
    public void recordIntake(Long intakeId, String side, String action,
                             CurrentActor actor, String detail) {
        jdbc.update("INSERT INTO customer_id_document_audit "
                        + "(customer_id, intake_id, document_id, action, document_side, "
                        + " actor_operator_id, actor_login_code, actor_name, actor_role, "
                        + " detail, created_at) "
                        + "VALUES (NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)",
                intakeId,
                action,
                side,
                actor != null ? actor.operatorId() : null,
                actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null,
                actor != null ? actor.role() : null,
                detail,
                LocalDateTime.now());
    }

    /**
     * 預かりを顧客へ紐付けた（V77）。<b>顧客と預かりの両方を指す唯一の行</b>なので、
     * 後から「この写しはどこから来たか」を辿れる。
     */
    @Transactional(propagation = Propagation.REQUIRED)
    public void recordAttach(Long customerId, Long intakeId, Long documentId, String side,
                             CurrentActor actor, String detail) {
        jdbc.update("INSERT INTO customer_id_document_audit "
                        + "(customer_id, intake_id, document_id, action, document_side, "
                        + " actor_operator_id, actor_login_code, actor_name, actor_role, "
                        + " detail, created_at) "
                        + "VALUES (?, ?, ?, 'ATTACH', ?, ?, ?, ?, ?, ?, ?)",
                customerId,
                intakeId,
                documentId,
                side,
                actor != null ? actor.operatorId() : null,
                actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null,
                actor != null ? actor.role() : null,
                detail,
                LocalDateTime.now());
    }

    /** 取引履歴の小図を 1 頁ぶん出したときの {@code action}（V145・規格 §3.7 R2） */
    public static final String THUMB_VIEW = "THUMB_VIEW";

    /** 顧客管理の一覧で証明書の小図を 1 頁ぶん出したときの {@code action}（V194・対象は customer_ids） */
    public static final String CUSTOMER_THUMB_VIEW = "CUSTOMER_THUMB_VIEW";

    /**
     * 取引履歴の「証件」列で小図を 1 頁ぶん出した（大王 2026-10-10 R2「1 頁につき 1 行・誰が・いつ・どの伝票」）。
     *
     * <p>🔴 <b>対象は {@code slip_ids} が指す。</b>{@code customer_id}・{@code intake_id}・{@code document_id} は
     * 3 つとも NULL（V77 の「customer_id が NULL なら intake_id が指す」の例外・移行の COMMENT に明記）。
     * 顧客の監査の時系列（customer_id で引く）にも預かりの監査（intake_id で引く）にも混ざらない。
     * {@code detail} は VARCHAR(300) で 100 件の id は入らないので、件数だけを書く。</p>
     *
     * <p>拡大して原図を見るのは従来どおり 1 枚ずつ VIEW / INTAKE_VIEW が残る（ここでは書かない）。</p>
     *
     * @param slipIds   小図を出した伝票（空は不可 —— CHECK {@code ck_customer_id_document_audit_thumb_target} も止める）
     * @param served    出した枚数
     * @param requested 頼まれた伝票の数
     */
    @Transactional(propagation = Propagation.REQUIRED)
    public void recordThumbView(java.util.List<Long> slipIds, int served, int requested, CurrentActor actor) {
        if (slipIds == null || slipIds.isEmpty()) {
            throw new IllegalArgumentException("小図の監査に伝票がありません");
        }
        // BIGINT[] は配列リテラルの文字列で渡して PG 側で型を付ける（id は Long なので引用符は混ざらない）
        String array = slipIds.stream().map(String::valueOf)
                .collect(java.util.stream.Collectors.joining(",", "{", "}"));
        jdbc.update("INSERT INTO customer_id_document_audit "
                        + "(customer_id, intake_id, document_id, action, document_side, "
                        + " actor_operator_id, actor_login_code, actor_name, actor_role, "
                        + " detail, created_at, slip_ids) "
                        + "VALUES (NULL, NULL, NULL, '" + THUMB_VIEW + "', 'FRONT', ?, ?, ?, ?, ?, ?, CAST(? AS BIGINT[]))",
                actor != null ? actor.operatorId() : null,
                actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null,
                actor != null ? actor.role() : null,
                "取引履歴 小図 " + served + "/" + requested + " 件",
                // DB の now() は RDS のタイムゾーン（UTC）なので使わない。アプリが JST を書く
                LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE),
                array);
    }

    /**
     * 顧客管理の一覧で 1 頁ぶんの証明書の小図を出した（V194・大王 2026-10-25「取引履歴と同じ＝1 頁 1 行」）。
     * 対象は {@code customer_ids}。顧客・預かり・控えの 3 列は NULL（1 人に決まらない）。
     *
     * @param customerIds 実際に小図を出した顧客（1 人以上）
     * @param served      出した枚数
     * @param requested   頼まれた顧客の数
     */
    public void recordCustomerThumbView(java.util.List<Long> customerIds, int served, int requested, CurrentActor actor) {
        if (customerIds == null || customerIds.isEmpty()) {
            throw new IllegalArgumentException("小図の監査に顧客がありません");
        }
        String array = customerIds.stream().map(String::valueOf)
                .collect(java.util.stream.Collectors.joining(",", "{", "}"));
        jdbc.update("INSERT INTO customer_id_document_audit "
                        + "(customer_id, intake_id, document_id, action, document_side, "
                        + " actor_operator_id, actor_login_code, actor_name, actor_role, "
                        + " detail, created_at, customer_ids) "
                        + "VALUES (NULL, NULL, NULL, '" + CUSTOMER_THUMB_VIEW + "', 'FRONT', ?, ?, ?, ?, ?, ?, CAST(? AS BIGINT[]))",
                actor != null ? actor.operatorId() : null,
                actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null,
                actor != null ? actor.role() : null,
                "顧客一覧 小図 " + served + "/" + requested + " 件",
                LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE),
                array);
    }
}
