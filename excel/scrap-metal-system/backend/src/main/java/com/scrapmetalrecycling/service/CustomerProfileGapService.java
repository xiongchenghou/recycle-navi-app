package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 「顧客資料 未完成」の一覧（計画 §2.5 / §2.11）。
 *
 * <h2>🔴 なぜこれを書いたか —— 索引だけが在って読み手が居なかった</h2>
 *
 * <p>V77 は<b>この一覧のために</b> 2 つの部分索引を作った:</p>
 * <ul>
 *   <li>{@code idx_customer_id_documents_unreviewed}
 *       （{@code ocr_status='DONE' AND ocr_reviewed_at IS NULL}）</li>
 *   <li>{@code idx_customers_address_missing}
 *       （{@code address IS NULL OR address = ''}）</li>
 * </ul>
 *
 * <p>ところが<b>どちらも読む口がどこにも無かった</b>。作った物に読み手が居ない
 * —— 例外もテスト失敗も出さず、機能だけが一度も起きない型の 4 本目・5 本目。</p>
 *
 * <h2>規矩④ — この便で出した物の<b>読み手</b>（名指し）</h2>
 *
 * <table>
 *   <tr><th>出した物</th><th>読む者</th></tr>
 *   <tr><td>{@code Kind.ID_DOCUMENT_FAILED}</td>
 *       <td>{@code ProfileGapPanel.tsx}（失敗の節を描き、「対応済みにする」を出す）</td></tr>
 *   <tr><td>{@code GapView.failedCount}</td>
 *       <td>{@code ProfileGapPanel.tsx}（見出しの数・0 件判定）</td></tr>
 *   <tr><td>{@code GapView.addressMissingTotal}</td>
 *       <td>{@code ProfileGapPanel.tsx}（「ほかに N 人」＝窓の外を消さないための差分）</td></tr>
 *   <tr><td>{@code RECENT_TRANSACTION_WINDOW_DAYS}</td>
 *       <td>この class の住所 2 問い合わせのみ。{@code CustomerProfileGapServiceTest} が
 *           定数を参照して固定する（数字を変えるとテストも追随する）</td></tr>
 * </table>
 *
 * <p>⚠️ 端点は増えない。{@code CustomerProfileGapController.parseKind} は
 * {@code Kind.values()} を回すので、新しい区分は<b>そのまま絞り込みに使える</b>。</p>
 *
 * <h2>🔴 ゼロに到達できる数だけを「警報」にする</h2>
 *
 * <p>§2.5:「未確認の数え方 = <b>『読んだが未確認』だけ</b>（ゼロに到達できる数）」。</p>
 *
 * <ul>
 *   <li><b>{@code DONE} だけ</b>を数える。{@code PENDING} は「まだ読んでいる」、
 *       {@code FAILED}/{@code SKIPPED} は<b>確認する中身が無い</b> ——
 *       混ぜると人が何をしても減らない数になり、鳴りっぱなしの警報に化ける</li>
 *   <li><b>住所が空</b>は別の区分として<b>数だけ</b>出す。9,300 人の旧顧客は
 *       「紙のみ済」で住所を持たないので（§2.11 が明記）、これを警報に混ぜると
 *       <b>永久にゼロにならない</b></li>
 * </ul>
 *
 * <h2>並びは「最後の取引が新しい順」（§5.3 の裁定）</h2>
 *
 * <p>次に来そうな客が上に来る＝直したことが次回すぐ効く。数年来ていない客は下へ沈む。</p>
 *
 * <h2>⚠️ 登録番号の区分は<b>まだ作れない</b></h2>
 *
 * <p>§2.5 は「証件と登録番号を 1 つの一覧に統合」と言うが、今日その半分は書けない ——
 * 照会の状態（{@code 未照会 / 未登録 / 取消}）を持つ列は<b>第 4 便（V78）</b>で入る。
 * 今日計算できるのは「番号が無い」だけで、<b>個人客は制度上 T 番号を取れない</b>
 * （§2.9-9）ので 9 割の顧客に永久に付く印になる —— まさに上で禁じた形。
 * だから <b>{@link Kind} に枠だけ用意して、区分は V78 で足す</b>。</p>
 */
@Service
public class CustomerProfileGapService {

    /** 一覧に出す上限。待办は「上から片付ける」ものなので、全件を運ばない */
    private static final int MAX_ITEMS = 100;

    /**
     * 住所の区分に出す「最近取引した」の窓（日）。<b>変えるならここ 1 行だけ。</b>
     *
     * <p>🔴 <b>2026-09-05 の本番実測</b>: 統合済みを除く顧客 9,258 人のうち
     * {@code last_transaction_at} が入っているのは <b>198 人だけ</b>で、しかもその全員が
     * <b>2026-09-01〜09-05 の 5 日間</b>に収まっている（9/1 の履歴退避で一度消え、
     * 取引するたびに入り直すため）。<b>したがって今日は 30 / 90 / 180 / 365 日の
     * どれを選んでも結果は同じ 197 件</b>で、日数そのものにはまだ意味が無い。
     * 意味が出るのは履歴が溜まってから。</p>
     *
     * <p>⚠️ {@code NULL} はこの比較で自動的に落ちる（＝一度も取引していない
     * 旧顧客 9,060 人は出ない）。これが 9,257 → 197 の主因であって、日数ではない。</p>
     */
    static final int RECENT_TRANSACTION_WINDOW_DAYS = 365;

    /**
     * 「最近取引した」の条件。<b>窓の外を消すのではなく、一覧に出さないだけ</b> ——
     * 全体の人数は {@code addressMissingTotal} で必ず返し、画面が「ほかに N 人」を出す。
     * 消すと「見えない＝無い」に化けて、帳簿要件の欠落が画面から蒸発する。
     */
    static final String RECENT_TRANSACTION_PREDICATE =
            "last_transaction_at >= now() - INTERVAL '" + RECENT_TRANSACTION_WINDOW_DAYS + " days'";
    private static final String RECENT_TRANSACTION = " AND " + RECENT_TRANSACTION_PREDICATE + " ";

    private final JdbcTemplate jdbc;

    public CustomerProfileGapService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 一覧の区分。<b>絞り込みで分けられる</b>（§2.5）。
     *
     * <p>{@code INVOICE_*} は V78 で足す（上の注記を参照）。</p>
     */
    public enum Kind {
        /** 読み取れたが人がまだ見ていない。<b>ゼロに到達できる数</b> */
        ID_DOCUMENT_UNREVIEWED,
        /**
         * 🔴 <b>読み取りに失敗した</b>。人がやるのは「確認」ではなく
         * <b>撮り直すか手で入れる</b>ことなので、{@link #ID_DOCUMENT_UNREVIEWED} と混ぜない。
         *
         * <p>これが無かったので、失敗した写しは<b>例外もログも警告も出さずに
         * 永久に放置</b>されていた（本番の写し 3 枚のうち 2 枚が FAILED・2026-09-05 実測）。</p>
         *
         * <p><b>出口</b>: 撮り直して成功すれば {@code DONE} になって
         * {@link #ID_DOCUMENT_UNREVIEWED} へ移る。手で入れた場合は
         * 「確認済みにする」（既存の {@code POST /{side}/ocr/review}）で消える ——
         * あの端点は {@code DONE} を要求せず<b>写しが在ることだけ</b>を見るので、
         * 失敗した写しにもそのまま押せる。だから<b>この数もゼロに到達できる</b>。</p>
         */
        ID_DOCUMENT_FAILED,
        /** 住所が空（§2.11: 両特例の帳簿要件なので控除の要件になった） */
        ADDRESS_MISSING
    }

    /**
     * @param unreviewedCount     読んだが未確認の<b>顧客数</b>
     * @param failedCount         読み取りに<b>失敗</b>した顧客数（撮り直しか手入力が要る）
     * @param addressMissingCount 住所が空で<b>最近取引した</b>顧客数（＝画面に出る数）
     * @param addressMissingTotal 住所が空の顧客数の<b>全体</b>。画面が「ほかに N 人」を出す。
     *                            <b>窓の外を消さない</b>ため必ず返す
     * @param oldestUnreviewedAt  いちばん古い未確認の写しが出来た時刻。
     *                            <b>件数だけだと慣れる</b>ので画面が経過日数を出す（§5.3）
     * @param items               上から片付ける順（最後の取引が新しい順）
     */
    public record GapView(int unreviewedCount, int failedCount,
                          int addressMissingCount, int addressMissingTotal,
                          LocalDateTime oldestUnreviewedAt, List<GapItem> items) {
    }

    /**
     * @param side 未確認の面。<b>画面はこれを使って確認の面を開く</b> ——
     *             「表」に固定すると、裏だけ未確認のとき空の面が開いて琥珀が降りない
     * @param contactId 法人の司機の写しならその担当者（null＝顧客本人・会社そのものの写し）。画面は確認・反映にこれを添える
     *                  （Q-20261009-05 F9: 添えないと会社の写しを探して 404、以前は全司機の同じ面に印が付いた）
     */
    public record GapItem(Kind kind, long customerId, String customerName, String plateNo,
                          String side, LocalDateTime since, LocalDateTime lastTransactionAt,
                          Long contactId, String contactName) {
    }

    @Transactional(readOnly = true)
    public GapView list(Kind only) {
        int unreviewed = countUnreviewed();
        int failed = countFailed();
        int addressMissing = countAddressMissing();
        int addressMissingTotal = countAddressMissingTotal();
        LocalDateTime oldest = oldestUnreviewedAt();

        List<GapItem> items = new java.util.ArrayList<>();
        if (only == null || only == Kind.ID_DOCUMENT_UNREVIEWED) items.addAll(unreviewedItems());
        if (only == null || only == Kind.ID_DOCUMENT_FAILED) items.addAll(failedItems());
        if (only == null || only == Kind.ADDRESS_MISSING) items.addAll(addressMissingItems());
        return new GapView(unreviewed, failed, addressMissing, addressMissingTotal, oldest, items);
    }

    /* ══════════════════ 読んだが未確認 ══════════════════ */

    /**
     * ⚠️ 数えるのは<b>人</b>（顧客本人、法人なら司機ごと）であって写しの枚数ではない。表と裏が両方未確認でも
     * 人がやることは 1 人ぶんなので、枚数で数えると「片付けても半分しか減らない」に見える。
     * 法人の司機は 1 人ずつ確認するので 1 人と数える（会社で畳むと 1 人確認しても数が減らない）。
     */
    private int countUnreviewed() {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(DISTINCT (d.customer_id, COALESCE(d.contact_id, 0))) FROM customer_id_documents d "
                        + "JOIN customers c ON c.id = d.customer_id "
                        + "WHERE d.ocr_status = 'DONE' AND d.ocr_reviewed_at IS NULL "
                        + "AND c.merged_into_customer_id IS NULL",
                Integer.class);
        return n == null ? 0 : n;
    }

    private LocalDateTime oldestUnreviewedAt() {
        return jdbc.queryForObject(
                "SELECT MIN(d.created_at) FROM customer_id_documents d "
                        + "JOIN customers c ON c.id = d.customer_id "
                        + "WHERE d.ocr_status = 'DONE' AND d.ocr_reviewed_at IS NULL "
                        + "AND c.merged_into_customer_id IS NULL",
                LocalDateTime.class);
    }

    /**
     * ⚠️ <b>統合された顧客は出さない</b>。名寄せで消えた側を待办に並べても、
     * 開いた先には誰も居ない（このリポジトリは統合済みの行が別の場所で悪さをした前科がある）。
     */
    private List<GapItem> unreviewedItems() {
        return jdbc.query(
                "SELECT c.id, c.name, c.plate_no, c.last_transaction_at, d.contact_id, ct.name AS contact_name, "
                        + "MIN(d.created_at) AS since, "
                        // 表を先に見る（伝票画面の既定と揃える）。両方未確認なら FRONT
                        + "MIN(CASE d.side WHEN 'FRONT' THEN 0 ELSE 1 END) AS side_rank "
                        + "FROM customer_id_documents d "
                        + "JOIN customers c ON c.id = d.customer_id "
                        + "LEFT JOIN customer_contacts ct ON ct.id = d.contact_id "
                        + "WHERE d.ocr_status = 'DONE' AND d.ocr_reviewed_at IS NULL "
                        + "AND c.merged_into_customer_id IS NULL "
                        // 法人の司機は 1 人 1 行（担当者ごとに確認する）
                        + "GROUP BY c.id, c.name, c.plate_no, c.last_transaction_at, d.contact_id, ct.name "
                        // 次に来そうな客が上（§5.3 の裁定）。来ていない客は最後
                        + "ORDER BY c.last_transaction_at DESC NULLS LAST, c.id DESC, d.contact_id NULLS FIRST "
                        + "LIMIT " + MAX_ITEMS,
                (rs, rowNum) -> new GapItem(
                        Kind.ID_DOCUMENT_UNREVIEWED,
                        rs.getLong("id"),
                        rs.getString("name"),
                        rs.getString("plate_no"),
                        rs.getInt("side_rank") == 0 ? "FRONT" : "BACK",
                        rs.getObject("since", LocalDateTime.class),
                        rs.getObject("last_transaction_at", LocalDateTime.class),
                        rs.getObject("contact_id", Long.class),
                        rs.getString("contact_name")));
    }

    /* ══════════════════ 読み取りに失敗（撮り直しか手入力） ══════════════════ */

    /**
     * ⚠️ <b>{@link #countUnreviewed()} と混ぜない。</b>人がやる作業が違う
     * （見比べて確認 vs 撮り直す）。混ぜると「確認」を押しても減らない数になり、
     * まさにこの機能が避けようとしている鳴りっぱなしの警報に戻る。
     *
     * <p>{@code ocr_reviewed_at IS NULL} を付けるのは<b>出口のため</b> ——
     * 手で入力して片付けた人が「確認済みにする」を押せば、ここから消える。</p>
     */
    private int countFailed() {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(DISTINCT (d.customer_id, COALESCE(d.contact_id, 0))) FROM customer_id_documents d "
                        + "JOIN customers c ON c.id = d.customer_id "
                        + "WHERE d.ocr_status = 'FAILED' AND d.ocr_reviewed_at IS NULL "
                        + "AND c.merged_into_customer_id IS NULL",
                Integer.class);
        return n == null ? 0 : n;
    }

    /**
     * 🔴 <b>顧客単位に畳まない —— 面ごとに 1 行出す。</b>
     *
     * <p>「対応済みにする」は {@code stampReviewed} が {@code WHERE customer_id=? AND side=?} で
     * <b>片面ずつ</b>印を付けるのに、{@link #countFailed()} は
     * {@code COUNT(DISTINCT customer_id)} で<b>顧客を数える</b>。
     * 畳んだままだと<b>表も裏も失敗している客</b>で 1 回目を押したとき、
     * 成功と言うのに一覧も数も変わらない —— <b>この機能が避けようとしている
     * 「押しても減らない」そのもの</b>になる（1.1 の複核 2026-09-05）。</p>
     *
     * <p>面ごとに出せば<b>押すたびに必ず 1 行消え</b>、両面とも片付いた時点で
     * 顧客が数からも落ちる。数（顧客）と行（面）の意味が違うことは画面が面を出すので分かる。</p>
     *
     * <p>⚠️ 本番では今日は起きていない（FAILED 2 枚は<b>別々の顧客に 1 枚ずつ</b>・
     * 両面 FAILED は 0 人・SSM 実測）。片面がもう一度失敗した日に生える。</p>
     */
    private List<GapItem> failedItems() {
        return jdbc.query(
                "SELECT c.id, c.name, c.plate_no, c.last_transaction_at, d.contact_id, ct.name AS contact_name, "
                        + "d.side AS side, d.created_at AS since "
                        + "FROM customer_id_documents d "
                        + "JOIN customers c ON c.id = d.customer_id "
                        + "LEFT JOIN customer_contacts ct ON ct.id = d.contact_id "
                        + "WHERE d.ocr_status = 'FAILED' AND d.ocr_reviewed_at IS NULL "
                        + "AND c.merged_into_customer_id IS NULL "
                        // 表を先に見る（伝票画面の既定と揃える）
                        + "ORDER BY c.last_transaction_at DESC NULLS LAST, c.id DESC, d.contact_id NULLS FIRST, "
                        + "CASE d.side WHEN 'FRONT' THEN 0 ELSE 1 END "
                        + "LIMIT " + MAX_ITEMS,
                (rs, rowNum) -> new GapItem(
                        Kind.ID_DOCUMENT_FAILED,
                        rs.getLong("id"),
                        rs.getString("name"),
                        rs.getString("plate_no"),
                        rs.getString("side"),
                        rs.getObject("since", LocalDateTime.class),
                        rs.getObject("last_transaction_at", LocalDateTime.class),
                        rs.getObject("contact_id", Long.class),
                        rs.getString("contact_name")));
    }

    /* ══════════════════ 住所が空（§2.11） ══════════════════ */

    /**
     * 🔴 <b>画面に出るのは「最近取引した」ぶんだけ</b>（大王の裁定 2026-09-05・B 案）。
     * 全体（9,257 人）を出すと<b>動かない数</b>になり、隣の「本当にゼロにできる数」まで
     * 一緒に無視される。窓の外は {@link #countAddressMissingTotal()} で必ず返す。
     */
    private int countAddressMissing() {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM customers "
                        + "WHERE (address IS NULL OR address = '') "
                        + "AND merged_into_customer_id IS NULL AND dormant_at IS NULL"
                        + RECENT_TRANSACTION,
                Integer.class);
        return n == null ? 0 : n;
    }

    /**
     * 窓の外も含めた全体。<b>これを返さないと「見えない＝無い」に化ける</b> ——
     * 帳簿要件の欠落が画面から蒸発するのは、鳴りっぱなしより悪い。
     */
    private int countAddressMissingTotal() {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM customers "
                        + "WHERE (address IS NULL OR address = '') "
                        + "AND merged_into_customer_id IS NULL AND dormant_at IS NULL",
                Integer.class);
        return n == null ? 0 : n;
    }

    private List<GapItem> addressMissingItems() {
        return jdbc.query(
                "SELECT id, name, plate_no, last_transaction_at FROM customers "
                        + "WHERE (address IS NULL OR address = '') "
                        + "AND merged_into_customer_id IS NULL AND dormant_at IS NULL"
                        + RECENT_TRANSACTION
                        // 上から片付ける順。窓で絞ってあるので NULLS LAST は届かないが、
                        // 窓を外したときに並びが壊れないよう残す
                        + "ORDER BY last_transaction_at DESC NULLS LAST, id DESC "
                        + "LIMIT " + MAX_ITEMS,
                (rs, rowNum) -> new GapItem(
                        Kind.ADDRESS_MISSING,
                        rs.getLong("id"),
                        rs.getString("name"),
                        rs.getString("plate_no"),
                        null,
                        null,
                        rs.getObject("last_transaction_at", LocalDateTime.class),
                        null,
                        null));
    }
}
