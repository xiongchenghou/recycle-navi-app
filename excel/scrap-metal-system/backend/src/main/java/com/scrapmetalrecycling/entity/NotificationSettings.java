package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 通知設定（シングルトン行: DB内に1行のみ）
 * メール(Gmail SMTP) + LINE Bot + Slack Webhook の設定を一元管理
 */
@TableName("notification_settings")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class NotificationSettings {

    @TableId(type = IdType.AUTO)
    private Long id;

    // ── メール設定 ──
    @Builder.Default
    private Boolean emailEnabled = false;

    /** 送信先メールアドレス（カンマ区切りで複数可） */
    private String emailTo;

    /** 税理士提出資料の正式送付先（一般通知の宛先とは共有しない） */
    private String taxReportEmailTo;

    /** SMTP ホスト */
    @Builder.Default
    private String smtpHost = "smtp.gmail.com";

    /** SMTP ポート */
    @Builder.Default
    private Integer smtpPort = 465;

    /** SMTP ユーザー名（送信元アドレス） */
    private String smtpUsername;

    /** SMTP パスワード（アプリパスワード） */
    private String smtpPassword;

    /** SSL有効化 */
    @Builder.Default
    private Boolean smtpSslEnabled = true;

    // ── LINE設定 ──
    @Builder.Default
    private Boolean lineEnabled = false;

    /** LINE Bot チャネルアクセストークン */
    private String lineBotToken;

    /** LINE 送信先グループID */
    private String lineGroupId;

    // ── Slack設定 ──
    @Builder.Default
    private Boolean slackEnabled = false;

    /** Slack Incoming Webhook URL（path 末尾がシークレット） */
    private String slackWebhookUrl;

    /** 買取伝票カードの宛先（#買取伝票・V158）。空なら {@link #slackWebhookUrl} へ落とす */
    private String slackPurchaseWebhookUrl;

    /** 販売伝票カードの宛先（#販売伝票・V158）。空なら {@link #slackWebhookUrl} へ落とす */
    private String slackSaleWebhookUrl;

    /** 営業日報の宛先（#経営日報・V161）。空なら Slack へは送らない（{@link #slackWebhookUrl} へ落とさない・メールは送る） */
    private String slackReportWebhookUrl;

    // ── 本文テンプレート（V39）──
    /**
     * 伝票通知の本文テンプレート。{@code {明細}} の位置に明細ブロックが入る。
     * <p><b>null / 空 = 既定の書式を使う。</b>既定は
     * {@code NotificationTemplateRenderer.DEFAULT_SLIP_TEMPLATE} が持つ —
     * DB に焼き込むと既定を改良しても保存済みの行が古いまま固まるため。</p>
     */
    private String slipTemplate;

    /** 明細1行のテンプレート。行数ぶん繰り返される。null / 空 = 既定。 */
    private String slipItemTemplate;

    /** メールを HTML の表で送るか（false = LINE/Slack と同じプレーンテキスト） */
    @Builder.Default
    private Boolean emailHtmlEnabled = true;

    // ── 売掛金リマインダ（V41）──
    /**
     * 期日接近・超過の売掛を毎朝まとめて通知するか。
     * <b>既定 false</b> — デプロイした瞬間に鳴り始めるのは事故。設定画面で意図して ON にする。
     * チャネルの ON/OFF は上のメール/LINE/Slack 設定を共用する。
     */
    @Builder.Default
    private Boolean receivableReminderEnabled = false;

    /** リマインダ本文テンプレート。null / 空 = 既定（DEFAULT_RECEIVABLE_TEMPLATE）。 */
    private String receivableTemplate;

    /** 買主 1 社ぶんのブロックのテンプレート。社数ぶん繰り返される。null / 空 = 既定。 */
    private String receivableItemTemplate;

    // ── 動作設定 ──
    /** 伝票作成時に自動通知するか */
    @Builder.Default
    private Boolean autoNotifyOnCreate = true;

    private LocalDateTime updatedAt;
}
