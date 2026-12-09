package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("company_settings")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CompanySettings {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String companyName;

    /** ロゴ画像（base64エンコード、data:image/png;base64,... 形式） */
    private String logoImage;

    /** スローガン・サブタイトル */
    @Builder.Default
    private String sloganText = "リサイクル管理システム";

    private String postalCode;
    private String address;
    private String phone;
    private String fax;
    private String businessHours;

    /** 電子印鑑画像（base64エンコード、data:image/png;base64,... 形式） */
    private String stampImage;

    /** 伝票フッターメモ1（例: ※5万円以上は、印紙代:200円はお客様のご負担となります。）
     *  ⚠️ 印紙税の非課税は「5万円<b>未満</b>」＝ちょうど5万円は課税。「5万円超」と書くと
     *  ちょうど5万円の客に印紙代を請求し損ねる（判定は util/StampDutyRule） */
    private String footerNote1;

    /** 伝票フッターメモ2（例: ＊価格に疑問がある場合はお知らせください...）*/
    private String footerNote2;

    /** インボイス制度: 適格請求書発行事業者登録番号 (T+13桁数字) */
    private String registrationNumber;

    /** 古物商許可番号。本人確認書の見出しに刷る（V120）。null = まだ入れていない */
    private String antiqueDealerLicenseNo;

    /** 金属くず買受業の届出番号（金属盗対策法）。本人確認書の見出しに刷る（V120）。null = まだ入れていない */
    private String metalScrapNotificationNo;

    @Builder.Default
    private String invoiceTitle = "仕入伝票";

    @Builder.Default
    private String weightTicketTitle = "計量票";

    @Builder.Default
    private String copy1Label = "仕入伝票(控)";

    @Builder.Default
    private String copy2Label = "仕入伝票";

    /** 商品選択画面で「常用」カテゴリを表示するか */
    @Builder.Default
    private Boolean showFrequentCategory = true;

    /** 全社既定の PC ナビ順（JSON の文字列配列）。個人設定が在ればそちらを優先する。 */
    private String defaultNavOrderJson;

    /** 全社既定の手機ナビ順（JSON の文字列配列）。PC と混ぜない。 */
    private String defaultMobileNavOrderJson;

    /** Web 日常主系统の運用開始日。Excel/VBA はこの日以降も应急写入通道として受け入れる。 */
    private LocalDate webPrimarySince;

    /**
     * 受付の無操作タイムアウト（分・1〜60・既定 3。V121・大王 2026-09-26）。客の操作のたびにこの分だけ延長。
     * ⚠️ 会社情報の保存（旧前端）はこの列を送らない —— null は {@code updateById} が SET から落とすので既存値が残る。
     */
    private Integer counterIdleMinutes;

    /**
     * Google マップの「口コミを書く」リンク（V211・裁定 280〔仮番〕）。空＝受付の iPad に評価の画面を一切出さない。
     * 店の Place ID はコードに書かない（店が替わっても設定だけで済む）。⚠️ 旧前端はこの列を送らない ——
     * null は {@code updateById} が SET から落とすので既存値が残る。消すときは空文字を送る。
     */
    private String googleReviewUrl;

    /**
     * 法定台帳 PDF の頁脚の会社の行（V237〔仮番〕）。空なら社名・古物商番号・金属くず届出番号から組み立てる。
     * 本番の既存行には V237 が今までコードに書いてあった文字列を入れてある（出力は不変）。
     */
    private String legalLedgerFooter;

    /** 行情メールの見出し・税理士資料で社名が空のときの短い名前（V237〔仮番〕）。空なら社名 */
    private String reportBrandName;

    private LocalDateTime updatedAt;
}
