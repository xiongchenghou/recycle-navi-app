package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CustomerMerge;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 顧客統合の付け替え（V11/F4）。
 *
 * <p><strong>不変条件: id 参照だけを付け替え、スナップショット列（*_name）には
 * 一切触れない。</strong>伝票・買掛金・出納帳が記録した当時の顧客名は
 * その時点の事実であり、マスタを直したからといって過去の記録を書き換えてはならない。
 * MergeSqlScopeTest がこの規律をSQL文字列レベルで固定している。</p>
 *
 * <p>テーブル名は動的に組み立てない（1テーブル1メソッド）。どのテーブルを
 * 付け替えるかがコード上で列挙されている状態を保つため。</p>
 */
@Mapper
public interface CustomerMergeMapper extends BaseMapper<CustomerMerge> {

    @Update("UPDATE slips SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointSlips(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 多人多車（V160）。伝票の「本次来た人」も統合先へ。付け替えないと、統合した客の車が
     * 「来た人」の数えから消える（名義だけ移って来店者が統合元に取り残される）。
     * 法人の司机（{@code visitor_contact_id}）は担当者 ID が統合で変わらない（{@code repointCustomerContacts}）ので不要。
     */
    @Update("UPDATE slips SET visitor_customer_id = #{targetId} WHERE visitor_customer_id = #{sourceId}")
    int repointSlipVisitors(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 便4 の法定台帳。<b>customer_id という「リンク」だけを移す。</b>
     * 氏名・住所・年齢は当時の事実の控えなので<b>1 文字も触らない</b> ——
     * 触ると「2026-01-10 に誰がいくらで売ったか」という法定記録が後から書き換わる。
     * 伝票（slips）と同じ扱い: 控えは固定、リンクは統合先へ。
     */
    @Update("UPDATE slip_legal_ledger SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointSlipLegalLedger(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    @Update("UPDATE purchase_payables SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointPurchasePayables(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    @Update("UPDATE purchase_payments SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointPurchasePayments(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    @Update("UPDATE invoices SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointInvoices(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    @Update("UPDATE shipments SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointShipments(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);



    @Update("UPDATE customer_events SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointCustomerEvents(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    @Update("UPDATE customer_billing_rules SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointCustomerBillingRules(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    @Update("UPDATE payments SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointPayments(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    @Update("UPDATE collection_logs SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointCollectionLogs(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /** V236〔仮番〕Excel の会社名 → 買主の対応（裁定 307）。統合元に結んだ名前は統合先へ（主キーは名前なので衝突しない） */
    @Update("UPDATE excel_buyer_aliases SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointExcelBuyerAliases(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 旧識別子（旧名・旧車号）の付け替え。
     *
     * <p>A→B のあと B→C と統合が連鎖したとき、A の旧名・旧車号は
     * customer_id=B のまま取り残される。B は統合済みなので
     * {@code CustomerFormerIdentityMapper} の JOIN 条件
     * （{@code c.merged_into_customer_id IS NULL}）で弾かれ、
     * <strong>A の旧車号で探しても0件</strong>という形で静かに壊れる。
     * データは C にあるのに引けない、が一番たちが悪い。
     * ここで customer_id を C へ引き継がせて連鎖に追随させる。</p>
     *
     * <p>※ customer_merges 側の target_customer_id は付け替えない —
     * あちらは「その時どちらへ統合したか」という記録であって、現在の所属ではない。</p>
     */
    @Update("UPDATE customer_former_identities SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId}")
    int repointCustomerFormerIdentities(@Param("sourceId") Long sourceId,
                                        @Param("targetId") Long targetId);

    /**
     * 身分証写しの画像を統合先へ（V74）。
     *
     * <p>{@code UNIQUE(customer_id, side)} があるので、<b>統合先に同じ面が既に在る行は移せない</b>。
     * {@code NOT EXISTS} で除いて統合元に残す —— 上書きも削除もしない。
     * どちらが「本物」かは機械には決められないし、取消の無い操作で写しを消すのは危険すぎる。
     * 残った枚数は {@link #countIdDocumentsOn} で数えて統合結果に出す（黙って残さない）。</p>
     *
     * <p>🔴 ぶつかりは V109 の 2 本の一意索引と<b>同じ区切り</b>で見る —— 本人の写しは本人の写しとだけ、
     * 担当者の写しは同じ担当者の写しとだけ。V74 の形（customer_id, side だけ）のままだと、統合先に
     * <b>誰かの</b>表面が 1 枚在るだけで統合元の担当者の写しが全部残り、担当者だけが移って写しを失う
     * （受付が司机を認められず同じ人を作り直す・2026-10-30 本番実測）。</p>
     */
    @Update("UPDATE customer_id_documents SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId} AND NOT EXISTS (" +
            "SELECT 1 FROM customer_id_documents t " +
            "WHERE t.customer_id = #{targetId} AND t.side = customer_id_documents.side " +
            "AND t.contact_id IS NOT DISTINCT FROM customer_id_documents.contact_id)")
    int repointCustomerIdDocuments(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 預かり証件（V77 {@code customer_id_document_intake}）の紐付け先を統合先へ。
     *
     * <p>🔴 <b>{@code attached_customer_id} だけを書き換え、{@code attached_at} には触れない</b>
     * （CHECK {@code ck_cid_intake_attached_pair}: 両方が NULL か両方が値）。付け替えないと、統合した瞬間に
     * 預かり証件が「統合済みで検索に出ない側」を指したまま取り残される（重複客工作台 W1・A 審）。</p>
     */
    @Update("UPDATE customer_id_document_intake SET attached_customer_id = #{targetId} " +
            "WHERE attached_customer_id = #{sourceId}")
    int repointCustomerIdDocumentIntake(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 社名の国税庁点検の控え（V125 {@code company_name_reviews}、主キー＝customer_id）を統合先へ。
     * 統合先に既に行が在れば<b>統合先のものを残し</b>、統合元のは移さない（主キーに当たるため。統合元の行は残る）。
     * 統合先に無いときだけ統合元のを移す。
     */
    @Update("UPDATE company_name_reviews SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId} AND NOT EXISTS (SELECT 1 FROM company_name_reviews t WHERE t.customer_id = #{targetId})")
    int repointCompanyNameReviews(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /** 身分証写しの監査（V74）。閲覧の記録は本体より長く要るので、必ず一緒に付け替える */
    @Update("UPDATE customer_id_document_audit SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId}")
    int repointCustomerIdDocumentAudit(@Param("sourceId") Long sourceId,
                                       @Param("targetId") Long targetId);

    /** スキャン作業行（V74）。3 分で失効する一時的な行だが、走っている最中の統合で迷子にしない */
    @Update("UPDATE customer_id_scan_jobs SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId}")
    int repointCustomerIdScanJobs(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    // ---------- V85 連絡先（担当者） ----------

    /**
     * <b>{@link #repointCustomerContacts} の直前にだけ</b>呼ぶ（V85）。
     * 統合先に既に主担当が居るときだけ、統合元の主担当を「主担当ではない」へ降ろす。
     *
     * <p>{@code uk_customer_contacts_one_primary (customer_id) WHERE is_primary} があるので、
     * 両方に主担当が居る状態で素直に付け替えると<b>統合そのものが制約違反で落ちる</b>。
     * かといって片方を黙って捨てると、法人の窓口で「誰に電話するか」が変わってしまう。</p>
     *
     * <p>どちらを主担当にするかは機械には決められない。既存の統合の規律
     * （<b>統合先に既に値があれば上書きせず、空いている欄だけ統合元から埋める</b> ——
     * {@code CustomerMergeService#carryIdDocumentMark} と同じ）に合わせ、
     * <b>統合先の主担当を残す</b>。統合先に主担当が居なければ {@code EXISTS} が偽になり
     * 1 行も触らない＝統合元の主担当がそのまま主担当として移る（空欄を埋める）。</p>
     *
     * <p>{@code updated_at} は<b>わざと動かす</b>。付け替え（{@link #repointVehicleCustomerLinks}）と違い、
     * これは行の中身が変わる変更で、顧客一覧に出る「主担当の電話」が実際に別の番号へ変わる。</p>
     *
     * <p>降ろした件数は戻り値で統合結果に出す —— 黙って降ろすと、画面は
     * 「主担当はこの人です」と言い続けるのに中身が入れ替わっている状態になる。</p>
     */
    @Update("UPDATE customer_contacts SET is_primary = FALSE, updated_at = #{now} " +
            "WHERE customer_id = #{sourceId} AND is_primary AND EXISTS (" +
            "SELECT 1 FROM customer_contacts t " +
            "WHERE t.customer_id = #{targetId} AND t.is_primary)")
    int demoteMergedPrimaryContact(@Param("sourceId") Long sourceId,
                                   @Param("targetId") Long targetId,
                                   @Param("now") LocalDateTime now);

    /**
     * 連絡先（担当者）を統合先へ（V85）。
     *
     * <p>付け替えないと、統合元に居た担当者と電話番号が
     * {@code merged_into_customer_id} が立った側 —— <b>どの画面からも開けない行</b> ——
     * に取り残される。生き残った会社の担当者一覧は空のまま、<b>例外も警告も出ない</b>。
     * 法人の受付は担当者名簿で人を確かめるので、この穴はその確認そのものを無効にする。</p>
     *
     * <p>名前の重複は許す（{@code customer_contacts} に名前の UNIQUE は無い）。
     * 同姓同名の別人が両社に居ることは普通にあり、機械が同一人物だと決めてよい根拠が無い。
     * 主担当の衝突だけが制約に触るので、{@link #demoteMergedPrimaryContact} で先に解く。</p>
     */
    @Update("UPDATE customer_contacts SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointCustomerContacts(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 連絡先の監査（V85）。本体と<b>必ず一緒に</b>付け替える（{@code customer_id_document_audit} と同じ理由）。
     *
     * <p>{@code contact_id} は連絡先と一緒に動くので触らない。customer_id を置いていくと、
     * 「誰がいつこの担当者を足した・消した」の記録だけが開けない顧客の側に残る。</p>
     */
    @Update("UPDATE customer_contact_audit SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId}")
    int repointCustomerContactAudit(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);
    // ---------- V93/V94 カウンターの受付 ----------

    /**
     * 受付セッション（V93）。10 分で失効する一時的な行だが、
     * {@code customer_id_scan_jobs} と同じ理由で走っている最中の統合で迷子にしない。
     */
    @Update("UPDATE counter_sessions SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId}")
    int repointCounterSessions(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 🔴 客が iPad に書いた署名（V94）。<b>残す側</b>なので必ず付け替える。
     *
     * <p>付け替えないと、名寄せした瞬間にその人の署名が
     * 「統合済みで検索に出ない側」へ取り残される —— 便 4 の署名別冊は
     * 法定の控えなので、取り残しは「その取引の署名が無い」と同じ意味になる。</p>
     */
    @Update("UPDATE counter_signatures SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId}")
    int repointCounterSignatures(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    // ---------- V80 来場車両の識別 ----------

    /**
     * 同じ車に対する「統合元の結び付き」を統合先の行へ<b>足し込む</b>（V80）。
     *
     * <p>{@code UNIQUE(vehicle_id, customer_id)} があるので、両方が同じ車に結び付いていると
     * 素の UPDATE は制約違反で落ちる。かといって統合元の行を黙って捨てると、
     * <b>人が画面で確認した回数がそのぶん消える</b> —— この件数は候補の並びと
     * 「自動で名乗ってよいか」の判定に効くので、消すと精度が静かに落ちる。</p>
     *
     * <p>だから足す。{@code active} は OR（片方でも現役なら現役）、
     * {@code last_confirmed_at} は新しいほう（{@code GREATEST} は NULL を無視する）。
     * 足し終えた統合元の行は {@link #deleteMergedVehicleCustomerLinks} で消す —— この 2 本は
     * <b>必ずこの順で対にして呼ぶ</b>（足す前に消すと件数が失われ、消さずに次へ進むと
     * {@link #repointVehicleCustomerLinks} が制約違反で落ちる）。</p>
     */
    @Update("UPDATE vehicle_customer_links t SET " +
            "confirm_count = t.confirm_count + s.confirm_count, " +
            "dismiss_count = t.dismiss_count + s.dismiss_count, " +
            "last_confirmed_at = GREATEST(t.last_confirmed_at, s.last_confirmed_at), " +
            "active = (t.active OR s.active), " +
            "updated_at = #{now} " +
            "FROM vehicle_customer_links s " +
            "WHERE s.customer_id = #{sourceId} AND t.customer_id = #{targetId} " +
            "AND t.vehicle_id = s.vehicle_id")
    int foldVehicleCustomerLinks(@Param("sourceId") Long sourceId,
                                 @Param("targetId") Long targetId,
                                 @Param("now") LocalDateTime now);

    /** 足し込みが済んだ統合元の行を消す（V80）。{@link #foldVehicleCustomerLinks} の直後にだけ呼ぶ */
    @Delete("DELETE FROM vehicle_customer_links s " +
            "WHERE s.customer_id = #{sourceId} AND EXISTS (" +
            "SELECT 1 FROM vehicle_customer_links t " +
            "WHERE t.customer_id = #{targetId} AND t.vehicle_id = s.vehicle_id)")
    int deleteMergedVehicleCustomerLinks(@Param("sourceId") Long sourceId,
                                         @Param("targetId") Long targetId);

    /**
     * ぶつからなかった結び付きを統合先へ（V80）。上の 2 本の<b>後に</b>呼ぶ。
     *
     * <p>{@code updated_at} は<b>わざと動かさない</b>。付け替えは「この結び付きの中身が変わった」
     * ではなく「持ち主の名前が 1 つにまとまった」だけで、いつ人が確認したかの記録を
     * 統合の日時で塗り潰す理由が無い。統合の事実は {@code customer_merges} に残る。
     * （{@code MergeSqlScopeTest} の「付け替えは customer_id しか SET しない」もこの形を要求する）</p>
     */
    @Update("UPDATE vehicle_customer_links SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId}")
    int repointVehicleCustomerLinks(@Param("sourceId") Long sourceId,
                                    @Param("targetId") Long targetId);

    /**
     * 窓口の顔照合の「停止の申し出」（V216）。統合元と統合先は同じ人なので、どちらかが断っていれば
     * 統合先も断ったことにする。統合先に既に在る行は残し（{@code customer_id} が主キー）、
     * 運べなかった統合元の行は {@link #deleteMergedFaceLeftovers} が消す。
     */
    @Update("UPDATE customer_face_opt_outs SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId} AND NOT EXISTS (" +
            "SELECT 1 FROM customer_face_opt_outs t WHERE t.customer_id = #{targetId})")
    int repointCustomerFaceOptOuts(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 窓口の顔照合の標準の顔（V216・1 人 1 枚）。統合先に顔が無いときだけ運ぶ。
     * 在れば統合先の顔を残し、統合元の顔は {@link #deleteMergedFaceLeftovers} が消す
     * （同じ人の顔を 2 枚持たない・統合済みの客の顔を残さない）。
     */
    @Update("UPDATE customer_faces SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId} AND NOT EXISTS (" +
            "SELECT 1 FROM customer_faces t WHERE t.customer_id = #{targetId})")
    int repointCustomerFaces(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * V223〔仮番〕引き留めの札（裁定 306）: 1 客 1 行。統合先に札が無いときだけ運ぶ。
     * 統合先に既に在れば統合先の札を残し、統合元の行は統合済みの客の行として残る（一覧は統合済みを出さない）。
     */
    @Update("UPDATE retention_watch_customers SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId} AND NOT EXISTS (" +
            "SELECT 1 FROM retention_watch_customers t WHERE t.customer_id = #{targetId})")
    int repointRetentionWatchCustomers(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /** V223〔仮番〕候補への答え。取り残すと統合先が「いいえ」と答えた客なのにまた候補に出る */
    @Update("UPDATE retention_candidate_reviews SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointRetentionCandidateReviews(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /** V223〔仮番〕連絡の記録。取り残すと「連絡した後に来たか」の効果が統合先で数えられない */
    @Update("UPDATE retention_contacts SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointRetentionContacts(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /** V223〔仮番〕店頭価格の補録の「誰から聞いたか」 */
    @Update("UPDATE competitor_quote_reports SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointCompetitorQuoteReports(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * V223〔仮番〕「離れそうな方」に入った記録。客×最後に来た日で 1 行なので、統合先に同じ日の行が無いものだけ運ぶ
     * （同じ日に両方が来ていたら統合先の行を残す）。取り残すと「戻ってきた」の数が統合先で欠ける。
     */
    @Update("UPDATE retention_absence_episodes SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId} AND NOT EXISTS (" +
            "SELECT 1 FROM retention_absence_episodes t WHERE t.customer_id = #{targetId} " +
            "AND t.last_visit_before = retention_absence_episodes.last_visit_before)")
    int repointRetentionAbsenceEpisodes(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * V228〔仮番〕価格のお知らせの同意（裁定 306 第③便）: 両方に行が在るとき、統合元を統合先へ畳む。
     * 統合元と統合先は同じ人なので<b>断りが勝つ</b>（どちらかが OFF なら OFF＝送らない側へ倒す）→ 次に ON → REASK → NONE。
     * 各塊（同意・停止・もう一度聞く）は統合先がその状態でなく統合元がその状態のときだけ統合元から写す。
     * 「聞いた」時刻は遅いほう（30 日の間隔を短くしない）。統合元の行は {@link #deleteMergedPriceNotifyLeftovers} が消す。
     */
    @Update("UPDATE price_notify_consents t SET " +
            "status = CASE WHEN t.status = 'OFF' OR s.status = 'OFF' THEN 'OFF' " +
            "WHEN t.status = 'ON' OR s.status = 'ON' THEN 'ON' " +
            "WHEN t.status = 'REASK' OR s.status = 'REASK' THEN 'REASK' ELSE 'NONE' END, " +
            "phone = CASE WHEN t.status <> 'ON' AND s.status = 'ON' THEN s.phone ELSE t.phone END, " +
            "text_version = CASE WHEN t.status <> 'ON' AND s.status = 'ON' THEN s.text_version ELSE t.text_version END, " +
            "consented_at = CASE WHEN t.status <> 'ON' AND s.status = 'ON' THEN s.consented_at ELSE t.consented_at END, " +
            "consent_session_id = CASE WHEN t.status <> 'ON' AND s.status = 'ON' THEN s.consent_session_id ELSE t.consent_session_id END, " +
            "consent_device_id = CASE WHEN t.status <> 'ON' AND s.status = 'ON' THEN s.consent_device_id ELSE t.consent_device_id END, " +
            "stopped_at = CASE WHEN t.status <> 'OFF' AND s.status = 'OFF' THEN s.stopped_at ELSE t.stopped_at END, " +
            "stopped_source = CASE WHEN t.status <> 'OFF' AND s.status = 'OFF' THEN s.stopped_source ELSE t.stopped_source END, " +
            "stopped_by = CASE WHEN t.status <> 'OFF' AND s.status = 'OFF' THEN s.stopped_by ELSE t.stopped_by END, " +
            "stop_reason = CASE WHEN t.status <> 'OFF' AND s.status = 'OFF' THEN s.stop_reason ELSE t.stop_reason END, " +
            "reask_by = CASE WHEN t.status <> 'REASK' AND s.status = 'REASK' THEN s.reask_by ELSE t.reask_by END, " +
            "reask_at = CASE WHEN t.status <> 'REASK' AND s.status = 'REASK' THEN s.reask_at ELSE t.reask_at END, " +
            "last_asked_at = GREATEST(t.last_asked_at, s.last_asked_at), updated_at = #{mergedAt} " +
            "FROM price_notify_consents s WHERE s.customer_id = #{sourceId} AND t.customer_id = #{targetId}")
    int foldPriceNotifyConsents(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId,
                                @Param("mergedAt") java.time.LocalDateTime mergedAt);

    /** V228〔仮番〕同意の行（1 客 1 行）: 統合先に行が無いときだけ運ぶ（在れば上の畳みが済ませている） */
    @Update("UPDATE price_notify_consents SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId} AND NOT EXISTS (" +
            "SELECT 1 FROM price_notify_consents t WHERE t.customer_id = #{targetId})")
    int repointPriceNotifyConsents(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /** V228〔仮番〕畳んだ後に残った統合元の同意の行 */
    @Delete("DELETE FROM price_notify_consents WHERE customer_id = #{sourceId}")
    int deleteMergedPriceNotifyLeftovers(@Param("sourceId") Long sourceId);

    /** V228〔仮番〕同意の変更の記録。取り残すと統合先の「変更履歴」と +7 日の数字から消える */
    @Update("UPDATE price_notify_consent_events SET customer_id = #{targetId} WHERE customer_id = #{sourceId}")
    int repointPriceNotifyConsentEvents(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /** 運べなかった統合元の申し出と顔、および申し出のある統合先の顔を消す（断った人の顔は持たない） */
    @Delete("DELETE FROM customer_face_opt_outs WHERE customer_id = #{sourceId}")
    int deleteMergedFaceOptOutLeftovers(@Param("sourceId") Long sourceId);

    @Delete("DELETE FROM customer_faces WHERE customer_id = #{sourceId} OR (customer_id = #{targetId} " +
            "AND EXISTS (SELECT 1 FROM customer_face_opt_outs o WHERE o.customer_id = #{targetId}))")
    int deleteMergedFaceLeftovers(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /**
     * 窓口の登録写真を統合先へ、<b>枠が空いている分だけ</b>（V80）。
     *
     * <p>1 人 {@code maxPerCustomer} 枚の上限はアプリ側で持っている決め事なので、統合で
     * 全部運ぶと上限を超えた顧客ができる。新しいほうから枠の残りだけ運び、
     * 運べなかった分は統合元に残して枚数を見せる（{@link #countPortraitsOn}）——
     * {@code customer_id_documents} と同じ作法で、黙って消さない。</p>
     *
     * <p>{@code UNIQUE(customer_id, sha256)} があるので、同じ画像が両方に在る行は
     * {@code NOT EXISTS} で除く（除いた分は「同じ写真が既に在る」なので失われていない）。</p>
     */
    @Update("UPDATE customer_portraits SET customer_id = #{targetId} " +
            "WHERE customer_id = #{sourceId} AND id IN (" +
            "SELECT s.id FROM customer_portraits s " +
            "WHERE s.customer_id = #{sourceId} AND NOT EXISTS (" +
            "SELECT 1 FROM customer_portraits t " +
            "WHERE t.customer_id = #{targetId} AND t.sha256 = s.sha256) " +
            "ORDER BY s.captured_on DESC NULLS LAST, s.id DESC " +
            "LIMIT GREATEST(0, #{maxPerCustomer} - (" +
            "SELECT COUNT(*) FROM customer_portraits t2 WHERE t2.customer_id = #{targetId})))")
    int repointCustomerPortraits(@Param("sourceId") Long sourceId,
                                 @Param("targetId") Long targetId,
                                 @Param("maxPerCustomer") int maxPerCustomer);

    // ---------- 参照 ----------

    /** 統合元に残った登録写真の枚数（枠が足りず運べなかった分・同じ画像が既に在った分）。V80 */
    @Select("SELECT COUNT(*) FROM customer_portraits WHERE customer_id = #{customerId}")
    int countPortraitsOn(@Param("customerId") Long customerId);


    /** 統合元に残った写しの枚数（同じ面がぶつかって移せなかった分）。V74 */
    @Select("SELECT COUNT(*) FROM customer_id_documents WHERE customer_id = #{customerId}")
    int countIdDocumentsOn(@Param("customerId") Long customerId);

    /** 連絡先の件数 — 統合プレビューで「N件が移る」と先に言うため。V85 */
    @Select("SELECT COUNT(*) FROM customer_contacts WHERE customer_id = #{customerId}")
    int countContactsOn(@Param("customerId") Long customerId);

    /**
     * 主担当が居るか — 統合プレビューで「両方に主担当が居る」を先に知らせるため。V85
     *
     * <p>プレビューは読むだけ。実際にどちらを残すかは {@link #demoteMergedPrimaryContact} が決める。</p>
     */
    @Select("SELECT EXISTS(SELECT 1 FROM customer_contacts " +
            "WHERE customer_id = #{customerId} AND is_primary)")
    boolean hasPrimaryContactOn(@Param("customerId") Long customerId);

    @Select("SELECT * FROM customer_merges WHERE target_customer_id = #{customerId} ORDER BY id DESC")
    List<CustomerMerge> findByTargetId(@Param("customerId") Long customerId);

    /** 未払い（UNPAID/PARTIAL）の買掛金件数 — 統合プレビューの警告用 */
    @Select("SELECT COUNT(*) FROM purchase_payables " +
            "WHERE customer_id = #{customerId} AND status IN ('UNPAID', 'PARTIAL')")
    int countOpenPayables(@Param("customerId") Long customerId);

    /**
     * Google 口コミのお願い（V211）の回数を統合先へ足し、最後に頼んだ時刻は遅いほうを残す（大王 11-14 卡答）。
     * 同じ人を 2 枚の档案で別々に数えていたので、足さないと 1 人に最多 3 回の約束が破れる。
     * GREATEST は NULL を無視する（片方にしか時刻が無くても残る）。
     */
    @Update("UPDATE customers t SET google_review_full_count = t.google_review_full_count + s.google_review_full_count, "
            + "google_review_last_full_at = GREATEST(t.google_review_last_full_at, s.google_review_last_full_at) "
            + "FROM customers s WHERE t.id = #{targetId} AND s.id = #{sourceId}")
    int addGoogleReviewAsks(@Param("sourceId") Long sourceId, @Param("targetId") Long targetId);

    /** 統合元の口コミ回数を 0 に戻す（足し込んだ後・二重に数えない）。 */
    @Update("UPDATE customers SET google_review_full_count = 0, google_review_last_full_at = NULL WHERE id = #{sourceId}")
    int clearGoogleReviewAsks(@Param("sourceId") Long sourceId);
}
