package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.NotificationSettingsMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;

import java.time.LocalDateTime;

/**
 * 通知設定サービス（シングルトン行管理）
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class NotificationSettingsService {

    private final NotificationSettingsMapper mapper;

    /**
     * 通知設定を取得（1行のみ）。存在しない場合はデフォルト値を返す
     */
    @Transactional(readOnly = true)
    public NotificationSettings get() {
        NotificationSettings settings = mapper.selectFirst();
        if (settings == null) {
            return NotificationSettings.builder().build();
        }
        return settings;
    }

    /**
     * 通知設定を保存（upsert: 既存があれば更新、なければ挿入）
     */
    public NotificationSettings save(NotificationSettings settings) {
        settings.setUpdatedAt(LocalDateTime.now());
        // 貼り付けで紛れ込む前後の空白をここで落とす。マスク表示は末尾の空白を
        // 見せないので、汚れたまま保存されると画面から原因が分からなくなる。
        if (settings.getSlackWebhookUrl() != null) {
            settings.setSlackWebhookUrl(settings.getSlackWebhookUrl().trim());
        }
        if (settings.getSlackPurchaseWebhookUrl() != null) {
            settings.setSlackPurchaseWebhookUrl(settings.getSlackPurchaseWebhookUrl().trim());
        }
        if (settings.getSlackSaleWebhookUrl() != null) {
            settings.setSlackSaleWebhookUrl(settings.getSlackSaleWebhookUrl().trim());
        }
        if (settings.getSlackReportWebhookUrl() != null) {
            settings.setSlackReportWebhookUrl(settings.getSlackReportWebhookUrl().trim());
        }
        mapper.lockSingleton();
        NotificationSettings old = mapper.selectFirstForUpdate();
        if (old == null) {
            // 一般通知APIから税理士専用列を作成・変更させない。
            settings.setTaxReportEmailTo(null);
            mapper.insert(settings);
        } else {
            settings.setId(old.getId());
            // パスワード/トークンが脱敏値(****)の場合はDB値を維持
            if (isMasked(settings.getSmtpPassword())) {
                settings.setSmtpPassword(old.getSmtpPassword());
            }
            if (isMasked(settings.getLineBotToken())) {
                settings.setLineBotToken(old.getLineBotToken());
            }
            // Slack Webhook URL も実質パスワード（URL を知る者は誰でも投稿できる）
            if (isMasked(settings.getSlackWebhookUrl())) {
                settings.setSlackWebhookUrl(old.getSlackWebhookUrl());
            }
            if (isMasked(settings.getSlackPurchaseWebhookUrl())) {
                settings.setSlackPurchaseWebhookUrl(old.getSlackPurchaseWebhookUrl());
            }
            if (isMasked(settings.getSlackSaleWebhookUrl())) {
                settings.setSlackSaleWebhookUrl(old.getSlackSaleWebhookUrl());
            }
            if (isMasked(settings.getSlackReportWebhookUrl())) {
                settings.setSlackReportWebhookUrl(old.getSlackReportWebhookUrl());
            }
            // 戻り値には現在値を載せるが、UPDATE句には税理士専用列を一切含めない。
            // 古い一般通知画面が専用宛先を持っていても、ここからは上書きできない。
            settings.setTaxReportEmailTo(old.getTaxReportEmailTo());
            var update = new UpdateWrapper<NotificationSettings>()
                    .eq("id", old.getId())
                    .set(settings.getEmailEnabled() != null,
                            "email_enabled", settings.getEmailEnabled())
                    .set(settings.getEmailTo() != null,
                            "email_to", settings.getEmailTo())
                    .set(settings.getSmtpHost() != null,
                            "smtp_host", settings.getSmtpHost())
                    .set(settings.getSmtpPort() != null,
                            "smtp_port", settings.getSmtpPort())
                    .set(settings.getSmtpUsername() != null,
                            "smtp_username", settings.getSmtpUsername())
                    .set(settings.getSmtpPassword() != null,
                            "smtp_password", settings.getSmtpPassword())
                    .set(settings.getSmtpSslEnabled() != null,
                            "smtp_ssl_enabled", settings.getSmtpSslEnabled())
                    .set(settings.getLineEnabled() != null,
                            "line_enabled", settings.getLineEnabled())
                    .set(settings.getLineBotToken() != null,
                            "line_bot_token", settings.getLineBotToken())
                    .set(settings.getLineGroupId() != null,
                            "line_group_id", settings.getLineGroupId())
                    .set(settings.getSlackEnabled() != null,
                            "slack_enabled", settings.getSlackEnabled())
                    .set(settings.getSlackWebhookUrl() != null,
                            "slack_webhook_url", settings.getSlackWebhookUrl())
                    .set(settings.getSlackPurchaseWebhookUrl() != null,
                            "slack_purchase_webhook_url", settings.getSlackPurchaseWebhookUrl())
                    .set(settings.getSlackSaleWebhookUrl() != null,
                            "slack_sale_webhook_url", settings.getSlackSaleWebhookUrl())
                    .set(settings.getSlackReportWebhookUrl() != null,
                            "slack_report_webhook_url", settings.getSlackReportWebhookUrl())
                    .set(settings.getSlipTemplate() != null,
                            "slip_template", settings.getSlipTemplate())
                    .set(settings.getSlipItemTemplate() != null,
                            "slip_item_template", settings.getSlipItemTemplate())
                    .set(settings.getEmailHtmlEnabled() != null,
                            "email_html_enabled", settings.getEmailHtmlEnabled())
                    .set(settings.getReceivableReminderEnabled() != null,
                            "receivable_reminder_enabled", settings.getReceivableReminderEnabled())
                    .set(settings.getReceivableTemplate() != null,
                            "receivable_template", settings.getReceivableTemplate())
                    .set(settings.getReceivableItemTemplate() != null,
                            "receivable_item_template", settings.getReceivableItemTemplate())
                    .set(settings.getAutoNotifyOnCreate() != null,
                            "auto_notify_on_create", settings.getAutoNotifyOnCreate())
                    .set("updated_at", settings.getUpdatedAt());
            mapper.update(null, update);
        }
        log.info("通知設定保存: email={}, line={}, slack={}",
                settings.getEmailEnabled(), settings.getLineEnabled(), settings.getSlackEnabled());
        return settings;
    }

    /**
     * 税理士提出資料の正式送付先だけを保存する。
     * 一般通知の emailTo や SMTP 秘密には触れない。
     */
    public NotificationSettings saveTaxReportRecipient(String email) {
        String normalized = normalizeSingleEmail(email);
        mapper.lockSingleton();
        NotificationSettings existing = mapper.selectFirstForUpdate();
        NotificationSettings settings;
        if (existing == null) {
            settings = NotificationSettings.builder()
                    .taxReportEmailTo(normalized)
                    .updatedAt(LocalDateTime.now())
                    .build();
            mapper.insert(settings);
        } else {
            settings = existing;
            settings.setTaxReportEmailTo(normalized);
            settings.setUpdatedAt(LocalDateTime.now());
            mapper.update(null, new UpdateWrapper<NotificationSettings>()
                    .eq("id", settings.getId())
                    .set("tax_report_email_to", normalized)
                    .set("updated_at", settings.getUpdatedAt()));
        }
        log.info("税理士提出資料の正式送付先を更新: configured={}", !normalized.isEmpty());
        return settings;
    }

    private String normalizeSingleEmail(String email) {
        String normalized = email == null ? "" : email.trim();
        if (normalized.isEmpty()) return "";
        if (normalized.length() > 320) {
            throw new IllegalArgumentException("メールアドレスは320文字以内で入力してください");
        }
        try {
            InternetAddress address = new InternetAddress(normalized, true);
            address.validate();
            if (address.getPersonal() != null || !normalized.equals(address.getAddress())) {
                throw new AddressException("単一のメールアドレスではありません");
            }
            return normalized;
        } catch (AddressException invalid) {
            throw new IllegalArgumentException("正しいメールアドレスを入力してください", invalid);
        }
    }

    /**
     * テスト送信用: 一時的に設定を適用してテスト
     */
    @Transactional(readOnly = true)
    public NotificationSettings getEffective() {
        return get();
    }

    /**
     * 脱敏値の検出: "****" を含む値（例: "mkxi****yqcw"）はマスクされたと判定
     */
    private boolean isMasked(String value) {
        if (value == null || value.isEmpty()) return false;
        return value.contains("****");
    }
}
