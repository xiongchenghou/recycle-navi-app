package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipTestScope;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.util.NameSearchKey;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Mapper
public interface CustomerMapper extends BaseMapper<Customer> {

    /**
     * 登録番号しらべの「本店のお客さまが使っている番号」（大王 2026-10-15 草稿 v3）。
     * 国税庁で登録済みと確かめた番号だけ・統合済みとテストの顧客は除く。名前の核で絞るのは呼び出し側（LegalForm）。
     */
    @Select("SELECT * FROM customers WHERE merged_into_customer_id IS NULL AND " + SlipTestScope.NOT_TEST
            + " AND invoice_registration_status = 'VERIFIED_REGISTERED' AND invoice_registration IS NOT NULL"
            + " AND invoice_registration <> '' AND name LIKE CONCAT('%', #{core}, '%')"
            + " ORDER BY invoice_registration_verified_at DESC NULLS LAST LIMIT 300")
    List<Customer> findVerifiedRegistrationsByNameLike(@Param("core") String core);

    /** 税理士月次報告（F2）: 顧客を一括取得（インボイス登録番号のフラグ判定用、N+1回避） */
    @Select("<script>" +
            "SELECT * FROM customers WHERE id IN " +
            "<foreach item='cid' collection='ids' open='(' separator=',' close=')'>" +
            "#{cid}" +
            "</foreach>" +
            "</script>")
    List<Customer> findByIdList(@Param("ids") List<Long> ids);

    /**
     * 顧客名あいまい検索の総件数（LIMIT なし。統合済みは除外）。
     * V11/F4: 統合済み顧客は結果から除外する。旧名で探した場合は
     * customer_former_identities 経由で統合先に解決される（CustomerService 側）。
     * ⚠️ OR 条件は必ず括弧で囲むこと — 囲まないと除外条件が最後の OR にしか効かない。
     */
    @Select("SELECT COUNT(*) FROM customers WHERE merged_into_customer_id IS NULL AND dormant_at IS NULL AND (" +
            "UPPER(name) LIKE UPPER(CONCAT('%', #{keyword}, '%')) " +
            "OR LOWER(pinyin) LIKE LOWER(CONCAT('%', #{keyword}, '%')) " +
            "OR LOWER(pinyin_initial) LIKE LOWER(CONCAT('%', #{keyword}, '%')) " +
            "OR name_kana LIKE CONCAT('%', #{keyword}, '%'))")
    int countByName(@Param("keyword") String keyword);

    /** 顧客名あいまい検索（ページング対応。統合済みは除外） */
    @Select("SELECT * FROM customers WHERE merged_into_customer_id IS NULL AND dormant_at IS NULL AND (" +
            "UPPER(name) LIKE UPPER(CONCAT('%', #{keyword}, '%')) " +
            "OR LOWER(pinyin) LIKE LOWER(CONCAT('%', #{keyword}, '%')) " +
            "OR LOWER(pinyin_initial) LIKE LOWER(CONCAT('%', #{keyword}, '%')) " +
            "OR name_kana LIKE CONCAT('%', #{keyword}, '%')) " +
            "ORDER BY last_transaction_at DESC NULLS LAST LIMIT #{limit} OFFSET #{offset}")
    List<Customer> searchByNamePaged(@Param("keyword") String keyword,
                                      @Param("limit") int limit,
                                      @Param("offset") int offset);

    /**
     * 与えられた顧客IDのうち、名前あいまい検索（searchByNamePaged と同じ述語）に
     * 直接ヒットするものだけを返す。
     *
     * <p>V11/F4: 旧名ヒットを統合先に解決したとき、その統合先が通常検索でも
     * ヒットしていれば同じ顧客が2回出てしまう。重複判定を Java 側で書き直すと
     * SQL の述語（拼音・ふりがな・大文字小文字）とズレるので、
     * <strong>同じ述語をSQLで再利用して</strong>照合する。</p>
     */
    @Select("<script>" +
            "SELECT id FROM customers WHERE merged_into_customer_id IS NULL AND id IN " +
            "<foreach item='cid' collection='ids' open='(' separator=',' close=')'>#{cid}</foreach>" +
            " AND (UPPER(name) LIKE UPPER(CONCAT('%', #{keyword}, '%')) " +
            "OR LOWER(pinyin) LIKE LOWER(CONCAT('%', #{keyword}, '%')) " +
            "OR LOWER(pinyin_initial) LIKE LOWER(CONCAT('%', #{keyword}, '%')) " +
            "OR name_kana LIKE CONCAT('%', #{keyword}, '%'))" +
            "</script>")
    List<Long> filterIdsMatchingName(@Param("ids") List<Long> ids,
                                      @Param("keyword") String keyword);

    /**
     * 車号完全一致検索（統合済みは除外）。
     *
     * <p>ORDER BY は前方一致版（{@link #findByPlateNoPrefix}）と同一。
     * 以前は並び順が無く、同じ車号に複数の顧客がぶら下がると（例: 6-01 に 5 件）
     * PostgreSQL の物理順＝毎回変わる順で出ていた。開単のたびに候補の位置が動くと
     * 押し間違いになるため、取引実績の多い順で固定する。</p>
     */
    @Select("SELECT * FROM customers WHERE merged_into_customer_id IS NULL AND dormant_at IS NULL AND plate_no = #{plateNo} " +
            "ORDER BY total_transactions DESC NULLS LAST, last_transaction_at DESC NULLS LAST")
    List<Customer> findByExactPlateNo(@Param("plateNo") String plateNo);

    /**
     * 🔴 Q-29（大王 2026-10-08）: 档案の車号が<b>空のときだけ</b>、伝票の車号を写す。既にある車号は触らない。
     * 新規登録の客・車号を入れずに作った客は plate_no が空のままで、伝票に車号があっても車号で引けなかった。
     * 一意索引 uk_customer_plate_full（車牌の各項＋ plate_no ＋ name）に当たらないよう、同じ名前・同じ車号の別行が
     * 在れば写さない（0 行更新）。
     *
     * @return 更新した行数（0 = すでに車号がある／統合済み／同名同車号の別行がある）
     */
    @Update("UPDATE customers SET plate_no = #{plateNo}, updated_at = #{now} "
            + "WHERE id = #{id} AND merged_into_customer_id IS NULL AND (plate_no IS NULL OR plate_no = '') "
            + "AND NOT EXISTS (SELECT 1 FROM customers o WHERE o.id <> customers.id AND o.plate_no = #{plateNo} "
            + "AND o.name = customers.name)")
    int fillPlateNoIfBlank(@Param("id") Long id, @Param("plateNo") String plateNo, @Param("now") LocalDateTime now);

    /**
     * 🔴 档案の種別（{@code customer_kind}）が<b>空のときだけ</b>開単で選んだ値を写す（大王 2026-10-14・裁定 Q2「只补空白」）。
     * 既に種別がある客・統合済みの客は 0 行（変えない）。
     */
    @Update("UPDATE customers SET customer_kind = #{kind}, updated_at = #{now} "
            + "WHERE id = #{id} AND merged_into_customer_id IS NULL AND customer_kind IS NULL")
    int fillCustomerKindIfBlank(@Param("id") Long id, @Param("kind") String kind, @Param("now") LocalDateTime now);

    /**
     * 🔴 档案の車号が伝票と同じなら、空の地名・分類番号・かなだけを伝票の値で埋める（大王 2026-10-13）。既にある値は変えない。
     * 埋めた結果の (地名, 分類, かな, 車号, 名前) が別の档案と同じになるなら（uk_customer_plate_full）埋めない（0 行）。
     * 档案に既にある項が伝票の項と 1 つでも違えば（同じ車号の別の車）、空の項も埋めない（0 行）——
     * 例: 档案「1234・分類 500」に「品川 300 あ 1234」の伝票 → 埋めると無い車「品川 500 あ 1234」になる（1.0 #808）。
     */
    @Update("UPDATE customers SET "
            + "plate_region = COALESCE(NULLIF(plate_region, ''), CAST(#{region} AS VARCHAR)), "
            + "plate_class = COALESCE(NULLIF(plate_class, ''), CAST(#{cls} AS VARCHAR)), "
            + "plate_kana = COALESCE(NULLIF(plate_kana, ''), CAST(#{kana} AS VARCHAR)), updated_at = #{now} "
            + "WHERE id = #{id} AND merged_into_customer_id IS NULL AND plate_no = #{plateNo} "
            + "AND ((COALESCE(plate_region, '') = '' AND CAST(#{region} AS VARCHAR) IS NOT NULL) "
            + "  OR (COALESCE(plate_class, '') = '' AND CAST(#{cls} AS VARCHAR) IS NOT NULL) "
            + "  OR (COALESCE(plate_kana, '') = '' AND CAST(#{kana} AS VARCHAR) IS NOT NULL)) "
            + "AND (COALESCE(plate_region, '') = '' OR CAST(#{region} AS VARCHAR) IS NULL OR plate_region = CAST(#{region} AS VARCHAR)) "
            + "AND (COALESCE(plate_class, '') = '' OR CAST(#{cls} AS VARCHAR) IS NULL OR plate_class = CAST(#{cls} AS VARCHAR)) "
            + "AND (COALESCE(plate_kana, '') = '' OR CAST(#{kana} AS VARCHAR) IS NULL OR plate_kana = CAST(#{kana} AS VARCHAR)) "
            + "AND NOT EXISTS (SELECT 1 FROM customers o WHERE o.id <> customers.id AND o.plate_no = customers.plate_no "
            + "  AND o.name = customers.name "
            + "  AND COALESCE(o.plate_region, '') = COALESCE(NULLIF(customers.plate_region, ''), CAST(#{region} AS VARCHAR), '') "
            + "  AND COALESCE(o.plate_class, '') = COALESCE(NULLIF(customers.plate_class, ''), CAST(#{cls} AS VARCHAR), '') "
            + "  AND COALESCE(o.plate_kana, '') = COALESCE(NULLIF(customers.plate_kana, ''), CAST(#{kana} AS VARCHAR), ''))")
    int fillPlateDetailsIfBlank(@Param("id") Long id, @Param("plateNo") String plateNo, @Param("region") String region,
                                @Param("cls") String cls, @Param("kana") String kana, @Param("now") LocalDateTime now);

    /**
     * 🔴 Q-29: 車号が空の档案でも、<b>その客の最近の伝票（作廃を除く）の車号</b>が入力と一致すれば候補に出す。
     * 档案に車号を書いていなかった新客（伝票には車号がある）が、車号で引けなかった。読むだけ（档案は書かない）。
     */
    @Select("SELECT c.* FROM customers c JOIN (SELECT DISTINCT ON (customer_id) customer_id, plate_no FROM slips "
            + "WHERE customer_id IS NOT NULL AND COALESCE(status,'SAVED') != 'VOID' AND plate_no IS NOT NULL "
            + "AND plate_no <> '' AND plate_no <> '0' ORDER BY customer_id, transaction_date DESC, id DESC) ls "
            + "ON ls.customer_id = c.id WHERE ls.plate_no = #{plateNo} AND c.merged_into_customer_id IS NULL AND c.dormant_at IS NULL "
            + "AND (c.plate_no IS NULL OR c.plate_no = '') ORDER BY c.last_transaction_at DESC NULLS LAST LIMIT 10")
    List<Customer> findBlankPlateByLatestSlipPlate(@Param("plateNo") String plateNo);

    /**
     * 🔴 档案の車号と違う車で来た客も、<b>その車号で伝票を切ったことがあれば</b>候補に出す（大王 2026-10-12「6988这个客户…扫描了，
     * 登陆了，也打印和记录出纳账了，2次了…还是搜索不到」）。法人は車が何台もあり、档案の車号は 1 つしか持てない
     * （株式会社の档案は 1909、今日の 2 枚は 6988 —— Q-29 の路は「档案の車号が空」の客だけだった）。
     * 作廃・テストの伝票は数えない。0 号（徒歩）は呼び出し側で除く。読むだけ（档案は書かない）。
     */
    @Select("SELECT u.customer_id, u.last_at, u.last_id, d.plate_region, d.plate_class, d.plate_kana, v.contact_id AS last_visitor_contact_id FROM (SELECT s.customer_id, MAX(s.transaction_date) AS last_at, MAX(s.id) AS last_id FROM slips s "
            + "WHERE s.plate_no = #{plateNo} AND s.customer_id IS NOT NULL AND COALESCE(s.status,'SAVED') != 'VOID' AND "
            + com.scrapmetalrecycling.util.SlipTestScope.NOT_TEST_S + " GROUP BY s.customer_id) u "
            + "JOIN customers c ON c.id = u.customer_id "
            // その車号の地名・分類番号・かなは、この客がこの車号で切った最近の伝票（詳細が 1 つでも在るもの）から取る（大王 2026-10-13）
            + "LEFT JOIN LATERAL (SELECT x.plate_region, x.plate_class, x.plate_kana FROM slips x WHERE x.customer_id = u.customer_id "
            + "AND x.plate_no = #{plateNo} AND COALESCE(x.status,'SAVED') != 'VOID' AND (COALESCE(x.plate_region,'') <> '' "
            + "OR COALESCE(x.plate_class,'') <> '' OR COALESCE(x.plate_kana,'') <> '') ORDER BY x.id DESC LIMIT 1) d ON true "
            // 🔴 この車号で最後に来た司機（本次司机が記録された最近の伝票・裁定 175）。合併で吸収された司機は残った方の id へ寄せる。
            //    前端は候補の司機カードの先頭に「★ 上次开这辆车」を付けるだけで、<b>自動では選ばない</b>（別人の日に前回の人として署名させない）
            + "LEFT JOIN LATERAL (SELECT COALESCE(cc.merged_into_contact_id, y.visitor_contact_id) AS contact_id FROM slips y "
            + "LEFT JOIN customer_contacts cc ON cc.id = y.visitor_contact_id WHERE y.customer_id = u.customer_id AND y.plate_no = #{plateNo} "
            + "AND y.visitor_contact_id IS NOT NULL AND COALESCE(y.status,'SAVED') != 'VOID' AND COALESCE(y.is_test, FALSE) = FALSE "
            + "ORDER BY y.id DESC LIMIT 1) v ON true "
            + "WHERE c.merged_into_customer_id IS NULL AND c.dormant_at IS NULL "
            + "ORDER BY u.last_at DESC NULLS LAST, u.last_id DESC LIMIT 20")
    List<java.util.Map<String, Object>> findSlipPlateUsers(@Param("plateNo") String plateNo);

    /**
     * 🔴 Q-29: その客の最近の伝票（作廃を除く）の車号を、新しい順に最大 5 つ。档案の車号が空の客を<b>名前で選んだ</b>とき、
     * 車号の枠を埋める材料にする（1 つなら自動・複数なら人が選ぶ）。読むだけ。
     */
    @Select("SELECT plate_no FROM slips WHERE customer_id = #{id} AND COALESCE(status,'SAVED') != 'VOID' "
            + "AND plate_no IS NOT NULL AND plate_no <> '' AND plate_no <> '0' "
            + "GROUP BY plate_no ORDER BY MAX(transaction_date) DESC, MAX(id) DESC LIMIT 5")
    List<String> recentSlipPlateNos(@Param("id") Long id);

    /**
     * 客ごとの「伝票で使った車」（作廃・テスト・0 号を除く）。1 台ずつへまとめるのは {@code PlateHistoryMerger}。読むだけ。
     */
    @Select("<script>SELECT customer_id, plate_no, COALESCE(plate_region,'') AS plate_region, "
            + "COALESCE(plate_class,'') AS plate_class, COALESCE(plate_kana,'') AS plate_kana, "
            + "MAX(transaction_date) AS last_at, COUNT(*) AS use_count FROM slips WHERE customer_id IN "
            + "<foreach collection='ids' item='id' open='(' separator=',' close=')'>#{id}</foreach> "
            + "AND COALESCE(status,'SAVED') != 'VOID' AND COALESCE(is_test, FALSE) = FALSE "
            + "AND plate_no IS NOT NULL AND plate_no != '' AND plate_no != '0' "
            + "GROUP BY customer_id, plate_no, COALESCE(plate_region,''), COALESCE(plate_class,''), COALESCE(plate_kana,'')</script>")
    List<java.util.Map<String, Object>> findSlipPlateUses(@Param("ids") List<Long> ids);

    /**
     * 売り先（買い手）一覧。販売伝票の顧客クイック選択パネル用（F8-B1）。
     *
     * <p>仕入先は 9000 件超あるが売り先は数十件。販売時に全件から探させないための専用経路。
     * 統合済み行は出さない（名寄せ後に消えた表記が候補に残ると押し間違いになる）。
     * 並びは「最近取引した順」— 常用の相手が自然に上へ来る。特定社のピン留めはしない
     * （名指しのハードコードは表記ゆれ事故の再来になる）。</p>
     */
    @Select("SELECT * FROM customers WHERE is_sales_partner = TRUE AND merged_into_customer_id IS NULL " +
            "ORDER BY last_transaction_at DESC NULLS LAST, total_transactions DESC NULLS LAST")
    List<Customer> findSalesPartners();

    /**
     * 車号前方一致検索（統合済みは除外。F8/P3-5）。
     * 日本のナンバープレート一連番号は最大4桁なので、1-3桁の入力では
     * 完全一致が必ず空になる。現場が「登録が無い」と誤認しないよう、
     * 前方一致で候補を出す。
     * ⚠️ prefix は Service 側で LIKE ワイルドカード（% _）を剥がしてから渡すこと。
     */
    @Select("SELECT * FROM customers WHERE merged_into_customer_id IS NULL AND dormant_at IS NULL " +
            "AND plate_no LIKE CONCAT(#{prefix}, '%') " +
            "ORDER BY total_transactions DESC NULLS LAST, last_transaction_at DESC NULLS LAST LIMIT 20")
    List<Customer> findByPlateNoPrefix(@Param("prefix") String prefix);

    /** 統合トランザクション用の行ロック（デッドロック回避のため id 昇順で取得すること） */
    @Select("SELECT * FROM customers WHERE id = #{id} FOR UPDATE")
    Customer selectByIdForUpdate(@Param("id") Long id);

    /**
     * 取引履歴の名前検索（大王裁定 2026-09-16 Q6）: 現名・ふりがな・拼音・旧名・担当者のどれかが<b>語をすべて含む</b>現役の顧客 id。
     * 伝票の顧客名は開単時の控えなので、改名後に今日の名前で探すと控えが旧名の伝票は LIKE で当たらない。
     * 呼び出し側はこの id 集合を {@code slips.customer_id IN (...)} で OR する。
     * 比べるのは {@link com.scrapmetalrecycling.util.NameSearchKey} の鍵（空白・全半角・ひらカタ・異体字・法人の語を畳む）。
     *
     * @param patterns {@code NameSearchKey.likePatterns} の結果。空で呼ばない（SQL にならない）
     */
    @Select("<script>SELECT DISTINCT c.id FROM customers c WHERE c.merged_into_customer_id IS NULL AND ("
            + NAME_TOKENS_OPEN + NameSearchKey.SQL_KEY_HEAD + "c.name" + NAME_TOKENS_CLOSE
            + " OR " + NAME_TOKENS_OPEN + NameSearchKey.SQL_KEY_HEAD + "c.name_kana" + NAME_TOKENS_CLOSE
            // 拼音は半角の小文字だけなので鍵を作らない（長い列に translate を掛けると検索全体の半分をここで食う）
            + " OR (<foreach collection='patterns' item='p' separator=' AND '>c.pinyin LIKE #{p}</foreach>)"
            + " OR (<foreach collection='patterns' item='p' separator=' AND '>c.pinyin_initial LIKE #{p}</foreach>)"
            + " OR EXISTS (SELECT 1 FROM customer_former_identities fi WHERE fi.customer_id = c.id AND "
            + NAME_TOKENS_OPEN + NameSearchKey.SQL_KEY_HEAD + "fi.former_name" + NAME_TOKENS_CLOSE + ")"
            // 法人は担当者の名前でも探せる
            + " OR EXISTS (SELECT 1 FROM customer_contacts cc WHERE cc.customer_id = c.id AND "
            + NAME_TOKENS_OPEN + NameSearchKey.SQL_KEY_HEAD + "cc.name" + NAME_TOKENS_CLOSE + ")"
            + ") LIMIT 500</script>")
    List<Long> findLiveCustomerIdsByNameOrFormerName(@Param("patterns") List<String> patterns);

    /** 上の問い合わせで列ごとに繰り返す「語をすべて含む」の前後 */
    String NAME_TOKENS_OPEN = "(<foreach collection='patterns' item='p' separator=' AND '>";
    String NAME_TOKENS_CLOSE = NameSearchKey.SQL_KEY_TAIL + " LIKE #{p}</foreach>)";

    /**
     * 取引履歴の電話検索: 顧客本人または担当者の電話が、数字だけにしたとき {@code digits} に等しい<b>現役</b>の顧客 id。
     * 全角数字は半角にし、数字以外（ハイフン・空白）は捨てて比べる。上限 500（満ちたら呼び出し側が打ち切りを知らせる）。
     */
    @Select("SELECT DISTINCT c.id FROM customers c "
            + "WHERE c.merged_into_customer_id IS NULL AND ("
            + "regexp_replace(translate(COALESCE(c.phone,''),'０１２３４５６７８９','0123456789'),'[^0-9]','','g') = #{digits} "
            + "OR EXISTS (SELECT 1 FROM customer_contacts cc WHERE cc.customer_id = c.id AND "
            + "regexp_replace(translate(COALESCE(cc.phone,''),'０１２３４５６７８９','0123456789'),'[^0-9]','','g') = #{digits})) LIMIT 500")
    List<Long> findLiveCustomerIdsByPhoneDigits(@Param("digits") String digits);

    /**
     * VBA 照合の第四段 — 旧識別子（{@code customer_former_identities}）からの反査。
     *
     * <p>Excel は主档の改名・換車・統合を知らないので、昨日までの (名前, 車号) を送り続ける。
     * 三段（現名・現車号）で外れた後にここで引く。当たる形は 3 通り:
     * (旧名, 旧号) の整対 ／ 旧名 + 現号（改名だけ）／ 現名 + 旧号（換車だけ）。
     * 名前の照合は {@code JapaneseNameNormalizer.SQL_NORMALIZED_NAME} と同じ記号の正規化。
     * 辿り着く先は<b>現役</b>（統合済みでない）の顧客だけ — 統合の敗者行に当たると
     * 伝票がどの顧客カードからも見えない場所へ積まれる。</p>
     *
     * <p>多命中は呼び出し側が「客人未定」（customer_id 空）にする（REQ 62-2: 推測して
     * 誰かに掛けない）。候補が 2 件以上あると分かれば十分なので LIMIT 3 で打ち切る。
     * {@code nameKeys} は空にしないこと（空だと IN () で SQL が壊れる）。</p>
     */
    /**
     * 旧名から登録番号のかたまりを外す SQL 式（V35 の錨と同じ正規表現）。
     * 統合の旧識別子は名寄せ当時の名前をそのまま控えていて、V35/V37 が主档から番号を外した後も
     * 「（株）COOLS（T1021001070384）」の形で残っている（退避リハーサル DB で 82 行中 38 行）。
     * 番号を外した名前で来ても当たるように、生の旧名と外した旧名の両方を照合する。
     */
    String FORMER_NAME_STRIPPED = "translate(btrim(regexp_replace(replace(COALESCE(fi.former_name,''), "
            + "COALESCE(substring(fi.former_name from "
            + "'[（(「]?[[:space:]]*[TＴ]?[[:space:]]*[0-9][0-9[:space:]]{11,18}[0-9][[:space:]]*[）)」]?'), ''), ''), "
            + "'[[:space:]]+$', '')), '():', '（）：')";

    @Select("<script>" +
            "SELECT DISTINCT c.id FROM customer_former_identities fi " +
            "JOIN customers c ON c.id = fi.customer_id AND c.merged_into_customer_id IS NULL " +
            "WHERE (" +
            "  (translate(COALESCE(fi.former_name,''), '():', '（）：') IN " +
            "  <foreach item='k' collection='nameKeys' open='(' separator=',' close=')'>#{k}</foreach>" +
            "   OR " + FORMER_NAME_STRIPPED + " IN " +
            "  <foreach item='k' collection='nameKeys' open='(' separator=',' close=')'>#{k}</foreach>)" +
            "  AND (#{plateNo} = '' OR fi.former_plate_no = #{plateNo} OR COALESCE(c.plate_no,'') = #{plateNo})" +
            ") OR (" +
            "  #{plateNo} != '' AND fi.former_plate_no = #{plateNo} " +
            "  AND translate(c.name, '():', '（）：') IN " +
            "  <foreach item='k' collection='nameKeys' open='(' separator=',' close=')'>#{k}</foreach>" +
            ") LIMIT 3" +
            "</script>")
    List<Long> findLiveCustomerIdsByFormerIdentity(@Param("nameKeys") List<String> nameKeys,
                                                   @Param("plateNo") String plateNo);

    /**
     * 唯一索引 {@code uk_customer_plate_full}（DataInitializer が起動時に作る、
     * (地名, 分類番号, かな, 車号, 名前) の 5 列・車号が空でない行だけ）と同じ鍵で
     * 「保存する前に衝突相手を探す」。
     *
     * <p>他の客へ統合済みの幽霊行は返す —— 呼び出し側は {@code merged_into_customer_id} を見て
     * 「現役の相手」と「幽霊」を言い分ける（VBA 同期は統合の鎖を辿って現役を探す）。
     * {@code excludeId} は更新中の本人。<b>本人へ統合済みの退役行は返さない</b>（修法 8・本番 37072 ← 47159）:
     * 残した客は統合元と同じ氏名・車牌へ直せてよく、V149 で索引も統合済みの行を数えない。
     * SQL で外すのは、{@code LIMIT 2} の枠を本人への退役行に食われて本当の相手が見えなくなるのを防ぐため。</p>
     */
    @Select("SELECT * FROM customers " +
            "WHERE COALESCE(plate_region,'') = COALESCE(#{plateRegion},'') " +
            "AND COALESCE(plate_class,'') = COALESCE(#{plateClass},'') " +
            "AND COALESCE(plate_kana,'') = COALESCE(#{plateKana},'') " +
            "AND COALESCE(plate_no,'') = COALESCE(#{plateNo},'') " +
            "AND name = #{name} AND id <> #{excludeId} " +
            "AND merged_into_customer_id IS DISTINCT FROM #{excludeId} " +
            "ORDER BY merged_into_customer_id NULLS FIRST, id LIMIT 2")
    List<Customer> findByPlateKey(@Param("plateRegion") String plateRegion,
                                  @Param("plateClass") String plateClass,
                                  @Param("plateKana") String plateKana,
                                  @Param("plateNo") String plateNo,
                                  @Param("name") String name,
                                  @Param("excludeId") Long excludeId);

    /** 高級組み合わせ検索（車号完全一致 + 名前あいまい/拼音 + 地域 + 時間範囲） */
    @Select("<script>" +
            "SELECT * FROM customers WHERE merged_into_customer_id IS NULL AND dormant_at IS NULL" +
            "<if test='plateNo != null and plateNo != \"\"'> AND plate_no = #{plateNo}</if>" +
            "<if test='name != null and name != \"\"'> AND (UPPER(name) LIKE UPPER(CONCAT('%', #{name}, '%')) " +
            "OR LOWER(pinyin) LIKE LOWER(CONCAT('%', #{name}, '%')) " +
            "OR LOWER(pinyin_initial) LIKE LOWER(CONCAT('%', #{name}, '%')))</if>" +
            "<if test='region != null and region != \"\"'> AND region = #{region}</if>" +
            "<if test='dateFrom != null'> AND last_transaction_at &gt;= #{dateFrom}</if>" +
            "<if test='dateTo != null'> AND last_transaction_at &lt; #{dateTo}</if>" +
            " ORDER BY last_transaction_at DESC NULLS LAST" +
            "</script>")
    List<Customer> advancedSearch(@Param("plateNo") String plateNo,
                                  @Param("name") String name,
                                  @Param("region") String region,
                                  @Param("dateFrom") LocalDateTime dateFrom,
                                  @Param("dateTo") LocalDateTime dateTo);

    /** 地域+キーワード検索（名前あいまい＋車号完全一致のOR） */
    @Select("SELECT * FROM customers WHERE merged_into_customer_id IS NULL AND dormant_at IS NULL AND region = #{region} AND (UPPER(name) LIKE UPPER(CONCAT('%', #{keyword}, '%')) OR plate_no = #{keyword}) ORDER BY last_transaction_at DESC NULLS LAST")
    List<Customer> searchByRegionAndKeyword(@Param("region") String region, @Param("keyword") String keyword);

    /**
     * 顧客ごとの「いちばん多く持ってきた品目」と、その回数・総回数。
     *
     * <p>候補一覧に出す見分けの材料（{@code CustomerDTO.usualProduct}）のための集計。
     * <b>候補は多くても数十件</b>なので、その ID だけを渡してその場で集計する
     * （実測 5 件で 1.5ms）。一覧全件に付ける値ではないので非正規化列は持たない。</p>
     *
     * <p>作廃は数えない。品名は伝票ごとに数える（1 枚に同じ品目が複数行あっても 1 回）。</p>
     */
    @Select("<script>" +
            "SELECT DISTINCT ON (p.customer_id) p.customer_id AS customer_id, " +
            "       p.product_name AS product_name, p.n AS hits, t.total AS total " +
            "FROM (SELECT s.customer_id, si.product_name, COUNT(DISTINCT s.id) AS n " +
            "      FROM slips s JOIN slip_items si ON si.slip_id = s.id " +
            "      WHERE COALESCE(s.status,'') &lt;&gt; 'VOID' AND COALESCE(si.product_name,'') &lt;&gt; '' " +
            "        AND s.customer_id IN <foreach item='id' collection='ids' open='(' separator=',' close=')'>#{id}</foreach> " +
            "      GROUP BY s.customer_id, si.product_name) p " +
            "JOIN (SELECT customer_id, COUNT(DISTINCT id) AS total FROM slips " +
            "      WHERE COALESCE(status,'') &lt;&gt; 'VOID' " +
            "        AND customer_id IN <foreach item='id' collection='ids' open='(' separator=',' close=')'>#{id}</foreach> " +
            "      GROUP BY customer_id) t ON t.customer_id = p.customer_id " +
            "ORDER BY p.customer_id, p.n DESC, p.product_name" +
            "</script>")
    List<Map<String, Object>> findUsualProducts(@Param("ids") List<Long> ids);

    /** 全地域リスト取得 */
    @Select("SELECT DISTINCT region FROM customers WHERE region IS NOT NULL AND region != '' ORDER BY region")
    List<String> findAllRegions();

    /*
     * ============================================================================
     * 顧客の取引統計の口径 — 仕入・販売を区別しない（この統一を崩さないこと）
     * ============================================================================
     *
     * 画面のラベルは「取引回数」「累計金額」であって「仕入金額」ではない。
     * この顧客とどれだけ商売したかを表す数字なので、売った相手なら売った額が入る。
     *
     * <p><b>なぜ以前の PURCHASE-only を撤回したか（P2-18 の再訂正）</b><br>
     * P2-18 は「一覧と詳細で数字が食い違う」を直すために、参照系を PURCHASE-only へ
     * 揃えた。しかし<b>キャッシュ列を書いている updateTransactionStats は売買を
     * 区別しないまま</b>だったため、日々の加算は売買混算・全件再計算は仕入のみ、という
     * 分裂が残った。結果、販売しかない顧客のキャッシュには売上額が積まれているのに、
     * 「統計再計算」を一度押すとその全額が消える状態になっていた
     * （本番相当データで 27 社・累計 ¥244,523,168 が対象）。
     * 参照系を書き込み系に合わせる方向で統一する。</p>
     *
     * <p>売買を同時に持つ顧客は 1 件も無いため（実測）、混算しても
     * 1 つの顧客カードに 2 方向の金額が混ざることは起きない。
     * 仮に将来そういう顧客が現れたら、方向別の列を持つ設計へ移すこと。</p>
     *
     * <p>統計レポートの「顧客貢献度ランキング」(SlipMapper.aggregateCustomerContribution) は
     * 列名が「仕入金額」で意味が違うため、あちらは PURCHASE-only のまま。</p>
     *
     * <p><b>V79 以降、total_* は「public の集計 + 履歴退避の基線」で定義される。</b>
     * 2026-09-01 に取引履歴を archive スキーマへ退避したので、public.slips を数えても
     * 退避前の回数・金額は出ない。退避分は {@code customers.archived_*}（退避スキーマから
     * {@code recompute_customer_archived_baseline()} が絶対値で書く）に持ち、
     * 加算（updateTransactionStats）は +1 のまま、再計算・基線戻し・減算の 3 本が基線を床にする。
     * <b>監査で突き合わせるのは {@code COUNT(*) FROM slips} ではなく
     * {@code archived_transactions + COUNT(成立 public 伝票)}</b>。</p>
     */

    /**
     * 顧客取引集計（取引回数、総金額、総重量、初回/最終取引日）。売買を区別しない。
     *
     * <p>V79 以降は「public の集計 + 履歴退避の基線（archived_*）」。退避前の伝票は public に
     * 無いので、public だけ数えると 2026-09-01 以前からの客が全員「0 回」になる。
     * {@code COUNT(s.id)}（{@code COUNT(*)} ではない）— LEFT JOIN で 1 行も当たらない
     * 新客を「1 回」と数えないため。LEAST / GREATEST は NULL を無視する（欲しい意味論 —
     * 片方しか無ければ在るほう。COALESCE へ「直さない」こと）。</p>
     */
    @Select("SELECT COUNT(s.id) + c.archived_transactions as tx_count, " +
            "COALESCE(SUM(s.total_amount),0) + c.archived_amount as total_amt, " +
            "COALESCE(SUM(s.total_net_weight),0) + c.archived_net_weight as total_wt, " +
            "LEAST(MIN(s.transaction_date), c.archived_first_transaction_at) as first_tx, " +
            "GREATEST(MAX(s.transaction_date), c.archived_last_transaction_at) as last_tx " +
            "FROM customers c LEFT JOIN slips s ON s.customer_id = c.id " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "WHERE c.id = #{customerId} GROUP BY c.id")
    Map<String, Object> getCustomerStats(@Param("customerId") Long customerId);

    /** 月別取引統計。売買を区別しない（販売先の詳細が全部 0 になるのを防ぐ） */
    @Select("SELECT TO_CHAR(transaction_date, 'YYYY-MM') as month, COUNT(*) as tx_count, " +
            "COALESCE(SUM(total_amount),0) as total_amount, COALESCE(SUM(total_net_weight),0) as total_weight " +
            "FROM slips WHERE customer_id = #{customerId} AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST + " " +
            "GROUP BY TO_CHAR(transaction_date, 'YYYY-MM') ORDER BY month")
    List<Map<String, Object>> getCustomerMonthlyStats(@Param("customerId") Long customerId);

    /** 品目別取引統計。売買を区別しない */
    @Select("SELECT si.product_name, COUNT(*) as tx_count, COALESCE(SUM(si.net_weight),0) as total_weight, " +
            "COALESCE(SUM(si.amount),0) as total_amount FROM slip_items si " +
            "JOIN slips s ON si.slip_id = s.id WHERE s.customer_id = #{customerId} AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "GROUP BY si.product_name ORDER BY total_amount DESC")
    List<Map<String, Object>> getCustomerProductStats(@Param("customerId") Long customerId);

    /**
     * 開単の同名確認の材料（裁定 227〔仮番〕）。統合済み・テスト・【廃止】は出さない。統合で残った旧名でも引く。
     * 売り先・法人への絞り込みは {@code CustomerService.findSameName}。
     */
    @Select("SELECT c.* FROM customers c WHERE c.merged_into_customer_id IS NULL "
            + "AND COALESCE(c.is_test, FALSE) = FALSE AND c.name NOT LIKE '%【廃止】%' AND ("
            + com.scrapmetalrecycling.util.SameNameKey.SQL_NAME + " = #{key} "
            + "OR EXISTS (SELECT 1 FROM customer_former_identities fi WHERE fi.customer_id = c.id AND "
            + com.scrapmetalrecycling.util.SameNameKey.SQL_FORMER_NAME + " = #{key})) "
            + "ORDER BY c.last_transaction_at DESC NULLS LAST, c.id DESC LIMIT 200")
    List<Customer> findBySameNameKey(@Param("key") String key);

    /**
     * 顧客の取引情報更新（伝票作成時に呼び出し）。
     * 売買を区別しない — 下の syncAllTransactionStats と同じ口径であること。
     * ここだけ区別しないまま参照系を仕入限定にしたのが、統計再計算で額が消えた原因。
     */
    @Update("UPDATE customers SET last_transaction_at = #{txDate}, " +
            "total_transactions = COALESCE(total_transactions, 0) + 1, " +
            "total_amount = COALESCE(total_amount, 0) + #{amount}, " +
            "updated_at = CURRENT_TIMESTAMP WHERE id = #{customerId}")
    void updateTransactionStats(@Param("customerId") Long customerId,
                                @Param("txDate") LocalDateTime txDate,
                                @Param("amount") BigDecimal amount);

    /**
     * 全顧客の取引統計を実際の伝票データから再計算。<b>この再計算が正本</b>。
     * <b>updateTransactionStats と同じ口径（売買を区別しない）</b>。
     * ここに slip_type の絞り込みを足すと、販売しかない顧客の累計が全額消える。
     *
     * <p><b>下書き(SAVED)は数えない</b>（2026-08 追加）。印刷した時点で現金を渡すのが
     * この業界の実務なので、SAVED は金が一円も動いていない＝取引ではない。
     * 実害: 顧客「山口」の累計が <b>¥315,604,839</b> と出ていたが、
     * その 99.8% はテスト入力の下書き 1 枚(¥314,996,500)で、真値は ¥608,339 だった。
     * 累計が全額下書きだった顧客も 3 件あった。</p>
     *
     * <p><b>加算側({@link #updateTransactionStats})は伝票の CREATE 時に走るので、
     * 下書きの間だけ累計が一時的に多く出る</b> — これは意図的に許容している。
     * 加算の時機を「印刷時」に移すと SlipService の3経路と VBA 同期を全部書き換えることになり、
     * 得られる正確さの割に危ない。下書きは普通すぐ印刷されるか作廃され
     * （作廃なら {@link #revertTransactionStats} が引く）、
     * <b>ズレはこの再計算が回れば必ず消える</b>。だから正本はこちら側に置く。</p>
     *
     * <p><b>V79: 履歴退避の基線を床にする。</b> 2026-09-01 の退避で public に成立伝票が
     * 無くなった 7,200 人の累計を、この再計算が 0 に潰していた。退避分は
     * {@code archived_*} に在るので、{@code total = 基線 + public の集計}、
     * {@code last_transaction_at = GREATEST(public の MAX, 基線の最終日)} で書く。
     * 「基線が変わったが public の集計は同じ」も直すため、WHERE の食い違い判定にも基線を入れる。</p>
     */
    @Update("UPDATE customers c SET " +
            "total_transactions = c.archived_transactions + COALESCE(s.cnt, 0), " +
            "total_amount = c.archived_amount + COALESCE(s.amt, 0), " +
            "last_transaction_at = GREATEST(s.last_tx, c.archived_last_transaction_at), " +
            "updated_at = CURRENT_TIMESTAMP " +
            "FROM (SELECT customer_id, COUNT(*) as cnt, SUM(total_amount) as amt, " +
            "MAX(transaction_date) as last_tx FROM slips WHERE COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST + " " +
            "GROUP BY customer_id) s " +
            "WHERE c.id = s.customer_id AND (" +
            "c.total_transactions IS DISTINCT FROM c.archived_transactions + COALESCE(s.cnt, 0) OR " +
            "c.total_amount IS DISTINCT FROM c.archived_amount + COALESCE(s.amt, 0) OR " +
            "c.last_transaction_at IS DISTINCT FROM GREATEST(s.last_tx, c.archived_last_transaction_at))")
    int syncAllTransactionStats();

    /**
     * 履歴退避の基線（archived_*）を退避スキーマから<b>絶対値</b>で再計算する（V79 の関数を呼ぶだけ）。
     *
     * <p>呼ぶのは 3 か所: V79 の移行・{@code reset-for-golive.sh}（退避直後）・
     * {@code CustomerMergeService}（統合元に merged_into を立てた直後 — 退避側の伝票は
     * 付け替えられないので、関数が鎖を辿って統合先へ算入し直す）。
     * 幂等なので何度呼んでも同じ値。退避スキーマが 1 つも無いのに基線を持つ顧客が居れば
     * 例外で止まる（退避データ消失の保険）。</p>
     *
     * @return 基線が変わった顧客数
     */
    /**
     * 取引履歴の行で「この人は誰か」を見分けるための材料を一括で引く（N+1 回避）。
     *
     * <p>🔴 <b>photo 列そのものを選ばないこと。</b> 800px の JPEG を base64 で持つ列で
     * 1 枚 120〜200KB、1 ページ最大 100 行なので、素直に選ぶと 1 回の一覧表示で
     * 十数 MB が DB からアプリへ流れる。ここが返すのは「在るか」の真偽だけで、
     * 実体は別口の {@code GET /customers/photo-thumbs?ids=} が疎らに縮めて返す。
     * {@code CustomerIdentitySqlScopeTest} がこの取り決めを文字列で固定している。</p>
     *
     * <p>{@code SELECT *} も禁止 — 将来 customers に重い列が増えた日に、
     * この経路が黙って道連れになる（V50 が operator_profiles を別表にしたのと同じ理由）。</p>
     */
    @Select("<script>" +
            "SELECT id, name, invoice_registration, features, customer_kind, " +
            "id_document_copied_at, id_document_type, " +
            "(NULLIF(photo, '') IS NOT NULL) AS has_photo " +
            "FROM customers WHERE id IN " +
            "<foreach item='cid' collection='ids' open='(' separator=',' close=')'>" +
            "#{cid}" +
            "</foreach>" +
            "</script>")
    List<Map<String, Object>> findIdentityFacts(@Param("ids") List<Long> ids);

    /**
     * 一覧のサムネ用に写真を疎らに引く。<b>id と photo だけ</b>（更新時刻は
     * キャッシュの鍵に使う）。呼び出し側が 100 件を上限に切ってから渡すこと。
     */
    @Select("<script>" +
            "SELECT id, photo, updated_at FROM customers " +
            "WHERE NULLIF(photo, '') IS NOT NULL AND id IN " +
            "<foreach item='cid' collection='ids' open='(' separator=',' close=')'>" +
            "#{cid}" +
            "</foreach>" +
            "</script>")
    List<Map<String, Object>> findPhotosForThumbs(@Param("ids") List<Long> ids);

    @Select("SELECT recompute_customer_archived_baseline()")
    int recomputeArchivedBaseline();

    /**
     * <b>成立伝票が public に 1 枚も無いのに累計が基線と食い違う顧客</b>を基線へ戻す。
     *
     * <p>{@link #syncAllTransactionStats()} だけでは<b>この顧客に永久に届かない</b> —
     * あちらは「成立伝票を GROUP BY した結果」と <code>c.id = s.customer_id</code> で
     * 内部結合するので、<b>成立伝票が無い顧客はそもそも右辺に現れない</b>。
     * 結果、累計だけが化石として残り続ける。</p>
     *
     * <p><b>V79 で「0 へ戻す」から「基線へ戻す」に変わった。</b> 2026-09-01 の履歴退避で
     * public に成立伝票が無い顧客が 7,200 人生まれたが、その人たちは退避前に何十回も来ている。
     * ここで 0 を書くと退避分の累計が消える（旧名 {@code zeroOutCustomersWithoutSettledSlips}
     * はその嘘の形をそのまま名乗っていたので改名した）。名寄せ済みの旧行は
     * {@code recompute_customer_archived_baseline()} が基線を 0 にしているので、ここでも 0 に落ちる。</p>
     *
     * <p>2026-08-14 の本番実測で <b>85 件・計 ¥635,936,100</b> が該当した:</p>
     * <ul>
     *   <li><b>70 件は名寄せ済みの旧行</b>（伝票は統合先へ移った）— 残しておくと
     *       統合先と<b>二重計上</b>になる。北村金属 ¥138,657,510 など</li>
     *   <li>伝票が1枚も無い歴史的な残骸</li>
     *   <li><b>伝票が全部下書きの顧客</b>（エムケイ ¥642,693 など、累計が全額下書きだった）</li>
     * </ul>
     *
     * <p>条件に「基線と食い違う」を入れているのは、<b>元から基線どおりの 9,000 件近くを
     * 毎回書き換えないため</b>（更新行数＝実際に直った件数、という意味も保てる）。</p>
     */
    @Update("UPDATE customers c SET total_transactions = c.archived_transactions, " +
            "total_amount = c.archived_amount, " +
            "last_transaction_at = c.archived_last_transaction_at, updated_at = CURRENT_TIMESTAMP " +
            "WHERE (c.total_transactions IS DISTINCT FROM c.archived_transactions " +
            "OR c.total_amount IS DISTINCT FROM c.archived_amount " +
            "OR c.last_transaction_at IS DISTINCT FROM c.archived_last_transaction_at) " +
            "AND NOT EXISTS (SELECT 1 FROM slips s WHERE s.customer_id = c.id " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + ")")
    int resetCustomersWithoutSettledSlipsToBaseline();

    /**
     * 顧客の取引情報を戻す（伝票VOID時に呼び出し）。売買を区別しない（加算側と対称）。
     * V79: 履歴退避の基線を割らない（作廃できるのは public の伝票だけなので、累計は基線より下がらない）。
     */
    @Update("UPDATE customers SET " +
            "total_transactions = GREATEST(COALESCE(total_transactions, 0) - 1, archived_transactions), " +
            "total_amount = GREATEST(COALESCE(total_amount, 0) - #{amount}, archived_amount), " +
            "last_transaction_at = GREATEST((SELECT MAX(transaction_date) FROM slips WHERE customer_id = #{customerId} AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST + "), archived_last_transaction_at), " +
            "updated_at = CURRENT_TIMESTAMP WHERE id = #{customerId}")
    void revertTransactionStats(@Param("customerId") Long customerId,
                                @Param("amount") BigDecimal amount);
}
