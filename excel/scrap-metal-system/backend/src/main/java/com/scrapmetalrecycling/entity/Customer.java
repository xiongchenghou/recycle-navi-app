package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("customers")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Customer {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String region;

    private String plateNo;

    /** 車牌地域名（横浜、品川 等） */
    private String plateRegion;

    /** 車牌分類番号（300、500 等） */
    private String plateClass;

    /** 車牌ひらがな（あ、さ 等） */
    private String plateKana;

    /**
     * TRUE = {@code plateNo} は真の車号ではない印（便6・裁定 C-3・V113）。
     *
     * <p>現場は昔から「車で来ていない客」に {@code 0} を付けている。実測（2026-09-20）で
     * <b>365 人</b>がこの 0 を持っており（2 位の車号は 58 人）、同じ 1 台に乗っている
     * はずがない ―― それでも Web 側には「0 は車なし」という約束が 1 行も無く、
     * 真の車号と同じ顔で並んでいた。</p>
     *
     * <p>⚠️ <b>画面と紙は従来どおり {@code plateNo} をそのまま出す</b>（客が自分で
     * 「私は 0 番」と覚えている）。この印は<b>数える側</b>のためだけに在る。</p>
     */
    private Boolean plateIsPlaceholder;

    private String name;

    /** フリガナ（カタカナ） */
    private String nameKana;

    private String features;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;

    private LocalDateTime lastTransactionAt;

    private String pinyin;

    private String pinyinInitial;

    @TableField(typeHandler = com.scrapmetalrecycling.handler.StringArrayTypeHandler.class)
    private String[] tags;

    /** 顧客写真（base64エンコード） */
    private String photo;

    private Integer totalTransactions;

    private BigDecimal totalAmount;

    // ===== 履歴退避の基線（V79） =====
    // 2026-09-01 の商用開始で取引履歴を archive_YYYYMMDD スキーマへ退避した分。
    // total_* は「public の集計 + この基線」で定義される（CustomerMapper の再計算 3 本が床にする）。
    // 値は recompute_customer_archived_baseline() が退避スキーマから絶対値で書く — Java からは書かない。

    /** 退避した成立伝票の枚数。findCustomerSequences の ROW_NUMBER に足して「何回目」を出す */
    private Integer archivedTransactions;

    /** 退避した成立伝票の税込合計 */
    private BigDecimal archivedAmount;

    /** 退避した成立伝票の正味重量の合計（kg）。顧客詳細の累計重量に足す */
    private BigDecimal archivedNetWeight;

    /** 退避した成立伝票の最古の取引日（顧客詳細の「初回取引」の床） */
    private LocalDateTime archivedFirstTransactionAt;

    /** 退避した成立伝票の最新の取引日（last_transaction_at の床） */
    private LocalDateTime archivedLastTransactionAt;

    // ===== 出荷・請求管理用拡張フィールド =====

    /** 支払条件（例: "月末締め翌月末払い", "納品後30日"） */
    private String paymentTerms;

    /** 与信限度額 */
    private BigDecimal creditLimit;

    /** 信用格付（A/B/C/D） */
    private String creditRating;

    /** 適格請求書発行事業者登録番号 */
    private String invoiceRegistration;

    /** 登録状況: UNVERIFIED / VERIFIED_REGISTERED / VERIFIED_NOT_FOUND */
    private String invoiceRegistrationStatus;

    /** 国税庁APIまたは担当者が登録状況を確認した時刻 */
    private LocalDateTime invoiceRegistrationVerifiedAt;

    /** NTA_API / MANUAL。未確認の入力元は MANUAL_ENTRY / LEGACY_ENTRY */
    private String invoiceRegistrationVerificationSource;

    /** 登録番号を最後に登録・変更した時刻と人（V192〔仮番〕・番号が変わったときだけ書く） */
    private LocalDateTime invoiceRegistrationEnteredAt;
    private String invoiceRegistrationEnteredBy;

    /** 屋号（V192〔仮番〕）。個人事業主だけが持ち、伝票の宛名に既定で使う（裁定 158 の続き・D 草稿 v2） */
    private String tradeName;

    /** 品質要件・特記事項 */
    private String qualityRequirements;

    // ===== 支払方法・買掛金管理（V7） =====

    /** 既定支払方法: CASH/MONTHLY/TRANSFER（null=CASH扱い） */
    private String defaultPaymentMethod;

    /** 月結の締日（1-31, 31=月末扱い） */
    private Integer closingDay;

    /** 月結の支払日（1-31, 31=月末扱い） */
    private Integer paymentDay;

    // ===== 取引区分（V19/M1） =====

    /**
     * この相手は売り先か（true = 売鉄＝お金が入る / false = 仕入＝お金が出る）。
     * 伝票種別の<b>既定</b>であって最終決定ではない — 伝票画面のスイッチが上書きする。
     *
     * <p>型を primitive boolean ではなく Boolean にしているのは、Lombok の getter 名を
     * {@code getIsSalesPartner()} に固定し、JSON プロパティ名と MyBatis-Plus の
     * 列名解決（isSalesPartner → is_sales_partner）を前端と一致させるため。
     * primitive にすると {@code isSalesPartner()} になり、JSON が salesPartner に化ける。</p>
     */
    private Boolean isSalesPartner;

    /** テストの回の受付の後に作られた顧客（V123・BOARD #66）。一覧に「テスト」の徽章。書くのは CounterSessionService.markTestSlip だけ */
    private Boolean isTest;

    /**
     * 販売時に既定で使う消費税率(%)（V25）。NULL = 会社既定(10%)。
     * 伝票側で個別に上書きできる（軽減税率 8% の取引など）。
     */
    private BigDecimal salesTaxRate;

    // ===== 売掛の回収条件（V26/F8） =====

    /**
     * 売掛の締日（1-31, 31=月末扱い）。closingDay は仕入(買掛)語義なので別列 —
     * 既買既売の相手（西田工業など）は買いと売りで条件が異なる。
     * salesPaymentDay と両方設定されている場合のみ入金予定日を自動計算する。
     */
    private Integer salesClosingDay;

    /** 売掛の入金日（1-31, 31=月末扱い）。締月の翌月のこの日に入金予定 */
    private Integer salesPaymentDay;

    // ===== 顧客統合（V11/F4） =====

    /**
     * 統合先の顧客ID。非NULL = この行は統合済みで、通常の一覧・検索から除外される。
     * 行自体は消さない（監査のため統合元を保全する）。取消（undo）は無い。
     */
    private Long mergedIntoCustomerId;

    private LocalDateTime mergedAt;

    /** 休眠（V149）。非NULL＝既定の候補／検索／一覧に出さない。消さない・伝票等は変わらない。また来る（伝票・証件の新規）と DB のトリガーが NULL に戻す */
    private LocalDateTime dormantAt;
    /** 休眠にした一括の批次（customer_dormancy_batches.id）。手動休眠は NULL */
    private Long dormantBatchId;

    // ===== 身分証（運転免許証）写しの追跡（V74） =====

    /**
     * 写しを取った時刻（JST）。<b>NULL = まだ取っていない</b>。
     *
     * <p>真偽値の列は持たない —— 持つと「はい」と時刻が食い違ったときに
     * どちらが正か決められなくなる。この 1 列が唯一の真偽源。</p>
     *
     * <p>⚠️ <b>この 3 列は {@code PUT /customers/{id}} からは絶対に書かない。</b>
     * 伝票画面は選んだ顧客を丸ごと持ち回って PUT へ返すので、DTO 経由で
     * 書けるようにすると「顧客を選んだだけで写しの標記が古い値へ巻き戻る」。
     * 動かすのは {@code /id-document/mark} とスキャン・アップロードだけ。</p>
     */
    private LocalDateTime idDocumentCopiedAt;

    /** 写しを取った操作員の表示名スナップショット（当時の名前。FK は張らない） */
    private String idDocumentCopiedBy;

    /** 証件種別: 運転免許証 / 在留カード / マイナンバーカード / パスポート / その他 */
    private String idDocumentType;

    /**
     * 住所。{@code region} は車牌の地名なので別物、{@code features} は自由メモなので別物。
     * 書き込みは {@code CustomerDTO.profileFieldsUpdate} を立てたときだけ（null=クリア）。
     */
    private String address;

    /** 生年月日。address と同じく profileFieldsUpdate 経由でだけ書く */
    private java.time.LocalDate birthDate;

    /**
     * 郵便番号（V111・便6 E-3）。address と同じく profileFieldsUpdate 経由でだけ書く。
     *
     * <p>⚠️ <b>NULL = 聞いていない</b>。空文字を入れない —— 空文字は「聞いたが無かった」に
     * 化けて、催促の対象から静かに外れる。</p>
     */
    private String postalCode;

    /**
     * 電話番号（V111・便6 E-3）。受付 iPad で客が申告した値がここへ戻る。
     *
     * <p>🔴 2026-09-19 まで<b>この列自体が無かった</b> —— iPad は毎回必須で電話を聞いていたのに、
     * 値は法定台帳へ控えるだけで主档には一度も戻らず、次に来たとき誰も掛けられなかった。</p>
     *
     * <p>⚠️ 法人の担当者の携帯は {@code customer_contacts} 側。会社の代表番号とは別物なので
     * ここへ混ぜない。</p>
     */
    private String phone;

    /**
     * 職業（V118・大王 2026-09-26 本人確認書 ②）。受付の iPad で<b>個人の客が答えた最新の値</b>。
     * 次に証件で一人に当たったとき「前回のご回答」として出す。法人には書かない。
     * 取引ごとの値は台帳（{@code slip_legal_ledger.counterparty_occupation}）に凍結される。NULL = まだ聞いていない。
     */
    private String occupation;

    /**
     * 証件番号（全号）。列名は {@code operator_profiles.id_document_no} に合わせてある。
     *
     * <p>⚠️ <b>この値は画面へ伏せずに出す（大王裁定 2026-09-03「写进主档且画面直接显示全号」）。</b>
     * 伏せ忘れではないので、伏せ字化しないこと。写し 1 枚ごとの読み取り結果
     * {@code customer_id_documents.doc_no} のほうは<b>状態・一覧の応答では</b>今までどおり
     * 伏せて返す（{@code GET .../ocr} だけは確認のために全号も併せて返す）——
     * <b>用途の違う 2 つの値</b>で、片方の規約をもう片方へ持ち込まない。</p>
     *
     * <p>書き込みは address / birthDate と同じ {@code profileFieldsUpdate} 意図フラグ経由だけ。</p>
     */
    private String idDocumentNo;

    // ===== 個人 / 法人（V77） =====

    /**
     * 人が明示した顧客区分: {@code CORPORATE} / {@code SOLE_PROPRIETOR} / {@code INDIVIDUAL}。
     *
     * <p><b>NULL = 未指定。</b>そのときだけ {@code CustomerCategoryResolver} の推定
     *（社名の正規表現）を使う。値が入っている行は<b>二度と自動では変わらない</b>
     *（大王裁定 2026-09-04「推定を既定にし、人が上書きできる」）。</p>
     *
     * <p>⚠️ <b>移行で埋めていない。</b>実測で 86.9% が消去法の「個人」に落ちるので、
     * 埋めると 8 割方が推定を記録に見せかけたものになる（V42 が避けた形）。</p>
     *
     * <p>⚠️ 3 値なのは推定器に合わせるため。個体户（{@code SOLE_PROPRIETOR}）は
     * インボイスの扱いが法人と違うので、2 分法へ潰さない。</p>
     */
    private String customerKind;
}
