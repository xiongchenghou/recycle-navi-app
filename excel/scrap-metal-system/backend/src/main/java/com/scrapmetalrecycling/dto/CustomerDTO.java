package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerDTO {

    private Long id;
    private String region;
    private String plateNo;
    private String plateRegion;
    private String plateClass;
    private String plateKana;
    private String name;
    private String nameKana;
    private String features;
    private String pinyin;
    private String pinyinInitial;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
    private LocalDateTime lastTransactionAt;
    private String[] tags;
    private String photo;
    private Integer totalTransactions;
    private BigDecimal totalAmount;

    // 出荷・請求管理用拡張フィールド
    private String paymentTerms;
    private BigDecimal creditLimit;
    private String creditRating;
    private String invoiceRegistration;
    private String invoiceRegistrationStatus;
    private LocalDateTime invoiceRegistrationVerifiedAt;
    private String invoiceRegistrationVerificationSource;
    /** 登録番号を最後に登録・変更した時刻と人（V192〔仮番〕・読むだけ） */
    private LocalDateTime invoiceRegistrationEnteredAt;
    private String invoiceRegistrationEnteredBy;
    /** 屋号（個人事業主だけ・伝票の宛名の既定）。更新で null は触らない・空文字は外す */
    private String tradeName;
    /** true のときだけ、番号と同時に人/APIが確認した状態を保存する。 */
    private Boolean invoiceRegistrationVerificationUpdate;
    private String qualityRequirements;

    // 支払方法・買掛金管理（V7）
    /** 既定支払方法: CASH/MONTHLY/TRANSFER（null=CASH扱い） */
    private String defaultPaymentMethod;
    /** 月結の締日（1-31, 31=月末扱い） */
    private Integer closingDay;
    /** 月結の支払日（1-31, 31=月末扱い） */
    private Integer paymentDay;
    /**
     * 支払条件3項目（defaultPaymentMethod/closingDay/paymentDay）の更新意図フラグ。
     * true のときのみ update() が3項目を書き込む（null=クリア）。
     * 未指定（null/false）の部分更新では3項目は一切変更されない
     * （Fix1: 部分更新PUTによる月結顧客の支払条件消失防止）。
     */
    private Boolean paymentTermsUpdate;

    // 取引区分（V19/M1）
    /**
     * この相手は売り先か（true = 売鉄）。伝票種別の既定値。
     * null（未指定）で送られた部分更新では既存値を変更しない — 車牌 inline 編集など
     * この項目を知らない画面が、黙ってフラグを落とさないため。
     */
    private Boolean isSalesPartner;

    /**
     * 読み取り専用の派生値: この客に作廃でない販売伝票が 1 枚でもあるか。
     * 「売り先」の実態は档案のフラグだけでなく実際の販売記録でも決まる（大王 2026-10-08
     * Q-20261008-04）。候補一覧の「売り先でない」警告と保存時の区分確認が、フラグが未設定の
     * 常連を誤って警告しないためだけに使う。書き込み口は無い。
     */
    private Boolean hasSales;

    /**
     * 読み取り専用の派生値: この客の収購伝票（全期間・作廃を除く・退避スキーマ含む）に付款方式＝月結が 1 枚でもあるか。
     * 開単の付款方式の既定値の根拠（大王 2026-10-08 Q-20261008-18「手動記録に月結があれば月結を既定、なければ現金」）。
     * 主档の default_payment_method は既定値に使わない。書き込み口は無い。
     */
    private Boolean hasMonthlyHistory;

    /** 読み取り専用の派生値: 付款方式の「この会社の支払は月結／現金」を操作員が一度判断した（customer_events の PAYMENT_DEFAULT）。判断済みには二度と聞かない（Q-20261008-18 修訂） */
    private Boolean paymentDefaultConfirmed;

    /**
     * 販売時の既定消費税率(%)（V25）。null = 会社既定(10%)。
     * isSalesPartner と同じく、null で送られた部分更新では既存値を変更しない。
     */
    private BigDecimal salesTaxRate;

    // 売掛の回収条件（V26/F8）
    /** 売掛の締日（1-31, 31=月末扱い）。closingDay は仕入語義なので別項目 */
    private Integer salesClosingDay;
    /** 売掛の入金日（1-31, 31=月末扱い） */
    private Integer salesPaymentDay;
    /**
     * 販売条件3項目（salesClosingDay/salesPaymentDay/salesTaxRate）の更新意図フラグ。
     * true のときのみ update() が3項目を書き込む（null=クリア）。
     * 未指定（null/false）の部分更新では3項目は一切変更されない
     * （paymentTermsUpdate と同じ仕組み。両フラグは互いに独立）。
     */
    private Boolean salesTermsUpdate;

    // 顧客統合（V11/F4）
    /** 統合先の顧客ID。非NULL = この顧客は統合済み（通常検索には現れない） */
    private Long mergedIntoCustomerId;
    private LocalDateTime mergedAt;
    /** 休眠にした時刻（非NULL＝休眠中。V149）。車号の完全一致で出た休眠档に「休眠」の徽標を付けるため */
    private LocalDateTime dormantAt;

    /**
     * この検索結果が旧名・旧車号で一致した場合 true。
     * UI は「旧: ○○」と添えて、統合先である本人を出していることを示す。
     */
    private Boolean matchedFormerIdentity;
    /**
     * 一致した旧名（matchedFormerIdentity=true のときのみ）。
     * ⚠️ フィールド名は固定契約 — フロントは formerName / formerPlateNo で読む。
     */
    private String formerName;
    /** 一致した旧車号（matchedFormerIdentity=true のときのみ） */
    private String formerPlateNo;

    /**
     * 「いつも持ってくる品目」。開単で車号を打ったときの<b>見分けの材料</b>。
     *
     * <p>画面に出ている名前・金額・回数・日付は、どれも<b>目の前のトラックを見ても確かめられない</b>。
     * これは確かめられる — 「この人はいつも銅を持ってくる」は荷台を見れば合う。
     * 本番ミラー実測で、2 回以上来た客 3,615 人のうち <b>3,419 人(94.6%)</b> に
     * 過半を占める品目があった（駒場 上雑品 273/278、山口 給湯器 191/195 など）。</p>
     *
     * <p>過半に満たないときは <b>null</b>。「いつも」と言えないものを「いつも」と出すと、
     * 見分けの材料どころか誤認の材料になる（{@code CustomerService.pickUsualProduct}）。
     * 候補一覧の経路でだけ詰める — 9,000 行の一覧で毎回集計する類の値ではない。</p>
     */
    private String usualProduct;

    /** V85: 候補を見分ける主担当。車号候補の少数件にだけ一括で詰める。 */
    private String primaryContactName;
    private String primaryContactPhone;
    /** 顧客写真または証件/名刺画像がある。候補から詳細を開く判断材料。 */
    private Boolean hasRelatedImages;

    /** 候補を選ぶ前の材料だけ。画像・証件番号・住所・生日を含めない。未取得は null。 */
    private CounterEvidence counterEvidence;

    /**
     * reusableFront* は「OCR へ渡す」を押した後に自動で採用されるか（受付後の資格と同じ判定・大王 2026-12-06）。
     * reuseReason* はそうならない理由（写しが無い客は null）—— 候補に「期限切れ・要再読取」等を出す。
     */
    public record CounterEvidence(Boolean hasFrontImage, Boolean hasBackImage, Boolean phonePresent,
                                  Boolean reusableFrontLive, Boolean reusableFrontTest, Boolean requiresContact,
                                  String reuseReasonLive, String reuseReasonTest) {
        public CounterEvidence(Boolean hasFrontImage, Boolean hasBackImage, Boolean phonePresent,
                               Boolean reusableFrontLive, Boolean reusableFrontTest, Boolean requiresContact) {
            this(hasFrontImage, hasBackImage, phonePresent, reusableFrontLive, reusableFrontTest, requiresContact, null, null);
        }
    }

    // ===== 車号候補の来店先験（Phase 0, vehicle-plate-customer-matching, 2026-09-04） =====

    /**
     * 直近12か月の来店回数（{@code public.slips ∪ archive_YYYYMMDD.slips}、作廃を除く）。
     * 9/1 リセットで {@code totalTransactions} が 0 に戻された後の並び替え材料。
     * 候補一覧の経路（{@code searchByPlateNo}/{@code searchByPlateNoPrefix}）でだけ詰める。
     * {@code customers.total_transactions} には一切書き戻さない — 9/1 リセットの裁定は動かさない。
     */
    private Integer visitCount12m;

    /**
     * 🔴 この車号で伝票を切った最後の日（YYYY-MM-DD・車号検索で伝票から当たった客だけ）。档案の車号と違う車（法人の 2 台目・換車）でも
     * 「その客の車」と見る根拠。前端は「最近 M/D 用过这个车号」と出し、選んでも車号の三択を出さない（大王 2026-10-12・6988）
     */
    private String slipPlateLastUsedAt;

    /**
     * 🔴 探した車号（車号検索で、伝票または合併前の档案の車号から当たった客）。前端は档案の車号と違えばこれを車牌に出す
     * （大王 2026-11-04「查谁你就出谁」）。档案は書き換えない。
     */
    private String slipPlateNo;

    /**
     * 🔴 その車号の地名・分類番号・かな（この客がこの車号で切った最近の伝票から）。档案の車号と違う車で来た客を選んだとき、
     * 車牌詳細を空にせずこれで埋める —— 档案の詳細は別の車のものなので使えない（大王 2026-10-13「点中以后…车牌详情…不给我显示」）
     */
    private String slipPlateRegion;
    private String slipPlateClass;
    private String slipPlateKana;

    /**
     * 🔴 この客が開いた車（開単の名前検索の候補だけ・大王 2026-11-04 問答卡）。新しい順に最大 50 台。
     * null＝この経路では調べていない（画面は今まで通り）。0 号は数えない。
     */
    private java.util.List<PlateHistoryEntry> plateHistory;
    /** 開いた車の総数（plateHistory が上限で切れていても本当の台数） */
    private Integer plateHistoryTotal;

    /**
     * 🔴 この車号で最後に来た司機の id（法人の候補だけ・本次司机が記録された伝票から・裁定 175）。前端は司機カードを先頭に並べ
     * 「★ 上次开这辆车」と印を付けるだけで、今回の司機には<b>自動で選ばない</b>。記録が無ければ null
     */
    private Long slipPlateLastContactId;

    /**
     * 🔴 存档の表面の写しから読んだ氏名（個人の本人の写しだけ・法人は null）。候補で「証明書：○○」と見せ、
     * 操作員が押せば客名をこの名前へ直す（大王 2026-10-12 問答卡・草図 JBSb9X4RT91jtD56zNnUQK）
     */
    private String idDocumentName;

    /**
     * 客名と {@link #idDocumentName} の関係: SAME（全く同じ）／NOTATION（空白・全半角・異体字だけ違う＝同じ方）／
     * EXPANDS（客名が姓だけで証件はその姓の全名）／DIFFERENT（別の名前・直す釦は出さない）／
     * BIRTH_MISMATCH（生年月日が档案と違う・直す釦は出さない）。判定は後端の 1 か所（{@code CustomerService.idNameRelation}）
     */
    private String idNameRelation;

    /**
     * 最終来店日時（全期間、{@code public ∪ archive}）。{@code customers.last_transaction_at}
     * とは別物（あちらは 9/1 以降のみ）。並び替えの第2キー。
     */
    private LocalDateTime lastVisitAt;

    /**
     * よく来る曜日（ISO 1=月〜7=日）。先験としては弱い（実測: 5回以上来た客のうち
     * 3時間窓に集中するのは17%）ので並び替えには使わない。表示用。
     */
    private Integer usualWeekday;

    /**
     * この検索結果の集合内で、この客の {@link #visitCount12m} が占める割合（0〜1）。
     * 同じ車号の中で「この人が何割を占めるか」の目安。分母が0（誰も archive に居ない）なら null。
     */
    private Double plateShare;

    // ===== 身分証写しの追跡（V74） =====

    /**
     * 写しを取った時刻（JST）。<b>読み取り専用</b> —— {@code PUT /customers/{id}} が
     * この値を受け取っても列は動かない。
     *
     * <p>伝票画面の {@code selectCustomer} は Customer を丸ごと持ち回り、そのまま
     * PUT へ返す。書き込み口をここに開けると「顧客を選んだだけで写しの標記が
     * 手元の古い値へ巻き戻る」。標記を動かすのは {@code PUT /customers/{id}/id-document/mark}
     * と、スキャン・アップロードの経路だけ。</p>
     */
    private LocalDateTime idDocumentCopiedAt;

    /** {@code idDocumentCopiedAt != null} の派生値。読み取り専用（前端のバッジ用） */
    private Boolean idDocumentCopied;

    /**
     * 住所。{@code region}（車牌の地名）とも {@code features}（自由メモ）とも別物。
     * 書き込みは {@link #profileFieldsUpdate} が true のときだけ。
     */
    private String address;

    /** 生年月日。address と同じく {@link #profileFieldsUpdate} 経由でだけ書く */
    private java.time.LocalDate birthDate;

    /** 郵便番号（V111・便6 E-3）。address と同じく {@link #profileFieldsUpdate} 経由でだけ書く */
    private String postalCode;

    /**
     * 電話番号（V111・便6 E-3）。受付 iPad で客が申告した値がここへ戻る。
     * address と同じく {@link #profileFieldsUpdate} 経由でだけ書く。
     */
    private String phone;

    /**
     * 証件番号（全号）。<b>伏せ字にしない</b> ——
     * 大王裁定 2026-09-03「写进主档且画面直接显示全号」。
     * 写し側 {@code customer_id_documents.doc_no} は別物で、あちらは<b>状態・一覧の応答では</b>
     * 伏せて返す（{@code GET .../ocr} だけは確認のために全号も併せて返す）。
     * 書き込みは {@link #profileFieldsUpdate} が true のときだけ。
     */
    private String idDocumentNo;

    /**
     * プロフィール5項目（address / birthDate / idDocumentNo / postalCode / phone）の更新意図フラグ。
     * true のときだけ update() が 5 列を UpdateWrapper で書き込む（null=クリア）。
     * 未指定（null/false）の部分更新では 3 列に一切触れない
     * （{@link #paymentTermsUpdate} と同じ仕組み。互いに独立）。
     *
     * <p>意図フラグが要るのは、{@code updateById} が null フィールドを SET 句から
     * 落とすため —— フラグ無しでは「住所を消す」が永久に効かない。</p>
     */
    private Boolean profileFieldsUpdate;

    /**
     * 人が明示した顧客区分（V77）: {@code CORPORATE} / {@code SOLE_PROPRIETOR} / {@code INDIVIDUAL}。
     * NULL = 未指定で推定に任せる。
     */
    private String customerKind;

    /**
     * 法人か（読み取り専用・保存では使わない）。顧客区分が空なら社名から推定した結果
     * （{@code CustomerCategoryResolver.isCorporate} —— 判定の出どころは 1 つ）。
     * 開単で手選びしたとき、法人なら「お名前を確かめる」確認を出さないために前端が読む（2026-09-26）。
     */
    private Boolean corporate;

    /**
     * 顧客区分の更新意図フラグ（V77）。
     *
     * <p>⚠️ <b>{@link #profileFieldsUpdate} に相乗りさせない。</b>あちらは
     * 「address / birthDate / idDocumentNo を3つまとめて書く（明示null=クリア）」という契約で、
     * 読み取り結果の反映がそのフラグを立てて3項目だけ送る。そこへ customerKind を混ぜると
     * <b>証件を反映するたびに顧客区分が黙って消える</b>。独立したフラグにするのはそのため
     *（{@link #paymentTermsUpdate} / {@link #salesTermsUpdate} と同じ作法）。</p>
     */
    private Boolean customerKindUpdate;

    /**
     * 資料の状態 4 項（読み取り専用・顧客管理の一覧だけが載せる。大王 2026-10-22 客户页大改）。
     * 判定式は {@code CustomerDataStatusSql} の 1 か所 —— 絞り込みと同じ式を SELECT して詰める。
     * 一覧以外の経路では null。
     */
    private DataStatus dataStatus;

    /**
     * @param idImageCount 表側の非テスト証件画像の枚数（写しの印 id_document_copied_at は見ない）
     * @param name         FULL＝全名 / SURNAME_ONLY＝姓だけ / UNSURE＝不確定 / CORPORATE＝法人（判定しない）
     * @param address      住所がある
     * @param phone        主档か連絡先のどれかに電話がある
     */
    public record DataStatus(int idImageCount, String name, boolean address, boolean phone) {}
}
