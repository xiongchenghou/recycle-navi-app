package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.service.NotificationSettingsService;
import com.scrapmetalrecycling.service.NotificationService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/notification-settings")
@RequiredArgsConstructor
public class NotificationSettingsController {

    private final NotificationSettingsService settingsService;
    private final NotificationService notificationService;
    private final com.scrapmetalrecycling.service.ReceivableReminderService receivableReminderService;
    private final com.scrapmetalrecycling.service.NotificationDeliveryLedgerService deliveryLedgerService;

    public record TaxReportRecipientRequest(String email) {}

    public record TaxReportRecipientResponse(String email) {}

    /** 税理士提出資料だけに使う正式宛先。一般通知の宛先とは独立。 */
    @RequireRole("ADMIN")
    @GetMapping("/tax-report-recipient")
    public ResponseEntity<TaxReportRecipientResponse> getTaxReportRecipient() {
        String email = settingsService.get().getTaxReportEmailTo();
        return ResponseEntity.ok(new TaxReportRecipientResponse(email == null ? "" : email));
    }

    /** 税理士提出資料の正式宛先だけを更新し、SMTP等の設定には触れない。 */
    @RequireRole("ADMIN")
    @PutMapping("/tax-report-recipient")
    public ResponseEntity<TaxReportRecipientResponse> saveTaxReportRecipient(
            @RequestBody TaxReportRecipientRequest body) {
        NotificationSettings saved = settingsService.saveTaxReportRecipient(body.email());
        return ResponseEntity.ok(new TaxReportRecipientResponse(saved.getTaxReportEmailTo()));
    }

    /**
     * 通知設定取得（パスワード/トークンは脱敏して返す）
     *
     * <p><b>ADMIN 限定。</b>脱敏してもなお、SMTP ホスト・送信元アドレス・宛先・
     * LINE グループ ID・Slack の宛先ワークスペース/チャンネルが読める。
     * これは「誰へ何が飛んでいるか」という運用情報で、伝票を打つだけの
     * OPERATOR に見せる理由が無い。</p>
     *
     * <p>V1 から `@RequireRole` が無く、ログインさえ通れば誰でも読める状態だった
     * （`RoleAuthInterceptor` はアノテーション非設置を「制限なし」と解釈する fail-open）。
     * 画面側は元から ADMIN 専用ルート（navConfig / RequireRole）なので、
     * この追加で壊れる導線は無い — API だけが三層のうち 1 枚欠けていた。</p>
     */
    @RequireRole("ADMIN")
    @GetMapping
    public ResponseEntity<NotificationSettings> get() {
        NotificationSettings settings = settingsService.get();
        return ResponseEntity.ok(maskSecrets(settings));
    }

    /**
     * 通知設定保存
     */
    @RequireRole("ADMIN")
    @PutMapping
    public ResponseEntity<NotificationSettings> save(@RequestBody NotificationSettings settings) {
        NotificationSettings saved = settingsService.save(settings);
        return ResponseEntity.ok(maskSecrets(saved));
    }

    /**
     * メールテスト送信
     */
    @RequireRole("ADMIN")
    @PostMapping("/test-email")
    public ResponseEntity<Map<String, Object>> testEmail() {
        boolean sent = notificationService.sendEmail(
                "テスト通知 — リサイクル管理システム",
                "これはテストメールです。\n通知設定が正しく構成されています。"
        );
        return ResponseEntity.ok(Map.of("success", sent));
    }

    /**
     * LINEテスト送信
     */
    @RequireRole("ADMIN")
    @PostMapping("/test-line")
    public ResponseEntity<Map<String, Object>> testLine() {
        boolean sent = notificationService.sendLineMessage("🔔 テスト通知\nリサイクル管理システムの通知設定が正しく構成されています。");
        return ResponseEntity.ok(Map.of("success", sent));
    }

    /**
     * 本文テンプレートのプレビュー（V39）。<b>送信はしない。</b>
     *
     * <p>サンプル伝票にテンプレートを差し込んだ結果を返す。
     * <b>実際の送信と同じ描画処理を通す</b>ので、前端で別実装して見た目がずれることが無い。
     * 保存前の値をそのまま受け取るため、保存しなくても仕上がりを確かめられる。</p>
     */
    @RequireRole("ADMIN")
    @PostMapping("/preview")
    public ResponseEntity<Map<String, Object>> preview(@RequestBody(required = false) Map<String, String> body) {
        String tpl = body == null ? null : body.get("slipTemplate");
        String itemTpl = body == null ? null : body.get("slipItemTemplate");
        return ResponseEntity.ok(Map.of(
                "text", notificationService.previewSlipMessage(tpl, itemTpl),
                "html", notificationService.previewSlipEmailHtml()));
    }

    /**
     * 既製テンプレート一覧（画面のプリセット選択用）。送信も保存もしない。
     */
    @RequireRole("ADMIN")
    @GetMapping("/template-presets")
    public ResponseEntity<java.util.List<com.scrapmetalrecycling.util.NotificationTemplateRenderer.Preset>> presets() {
        return ResponseEntity.ok(com.scrapmetalrecycling.util.NotificationTemplateRenderer.PRESETS);
    }

    /**
     * Slackテスト送信
     */
    @RequireRole("ADMIN")
    @PostMapping("/test-slack")
    public ResponseEntity<Map<String, Object>> testSlack() {
        // 既定・#買取伝票・#販売伝票へそれぞれ送る。success は「設定済みの宛先が全部届いた」
        Map<String, String> results = notificationService.sendSlackTestAll();
        boolean sent = results.containsValue("SENT") && !results.containsValue("FAILED");
        return ResponseEntity.ok(Map.of("success", sent, "results", results));
    }

    /**
     * 売掛金リマインダ本文のプレビュー（V41）。<b>送信はしない。</b>
     * 伝票の /preview と同じ原則: 実送信と同一の描画経路 + サンプル値。
     * 端点を分けるのは、既存 /preview の body 契約（slipTemplate 鍵）を壊さないため。
     */
    @RequireRole("ADMIN")
    @PostMapping("/preview-receivable")
    public ResponseEntity<Map<String, Object>> previewReceivable(
            @RequestBody(required = false) Map<String, String> body) {
        String tpl = body == null ? null : body.get("receivableTemplate");
        String itemTpl = body == null ? null : body.get("receivableItemTemplate");
        return ResponseEntity.ok(Map.of(
                "text", notificationService.previewReceivableMessage(tpl, itemTpl)));
    }

    /**
     * 売掛金リマインダの既製テンプレート一覧。
     * 既存 /template-presets（伝票用）へ混ぜると前端の期待が壊れるので別端点。
     */
    @RequireRole("ADMIN")
    @GetMapping("/receivable-template-presets")
    public ResponseEntity<java.util.List<com.scrapmetalrecycling.util.NotificationTemplateRenderer.Preset>> receivablePresets() {
        return ResponseEntity.ok(com.scrapmetalrecycling.util.NotificationTemplateRenderer.RECEIVABLE_PRESETS);
    }

    /**
     * 売掛金リマインダを<b>今すぐ実行</b>する（V41）。
     *
     * <p>test-* と同じく「DB に保存済みの設定」で走る本物の実行 —
     * 対象の抽出・防重複判定・送信・標記まで定期実行と完全に同じ経路。
     * デプロイ直後に「本当に鳴るか」を毎朝 9 時まで待たずに確かめるための口。</p>
     */
    @RequireRole("ADMIN")
    @PostMapping("/run-receivable-reminder")
    public ResponseEntity<Map<String, Object>> runReceivableReminder() {
        return ResponseEntity.ok(receivableReminderService.runOnce());
    }

    /** 最近の自動通知。本文と通知先の秘密情報は返さない。 */
    @RequireRole("ADMIN")
    @GetMapping("/deliveries")
    public ResponseEntity<java.util.List<com.scrapmetalrecycling.dto.NotificationDeliveryDTO>> deliveries(
            @RequestParam(defaultValue = "30") int limit) {
        return ResponseEntity.ok(deliveryLedgerService.recent(limit));
    }

    /** FAILED の一件だけを、現在保存されている同チャネル設定で明示的に再送する。 */
    @RequireRole("ADMIN")
    @PostMapping("/deliveries/{id}/retry")
    public ResponseEntity<com.scrapmetalrecycling.dto.NotificationDeliveryDTO> retryDelivery(
            @PathVariable long id) {
        return ResponseEntity.ok(notificationService.retryDelivery(id));
    }

    /**
     * パスワード・トークンを脱敏（API返却時にマスク）
     */
    private NotificationSettings maskSecrets(NotificationSettings settings) {
        NotificationSettings masked = NotificationSettings.builder()
                .id(settings.getId())
                .emailEnabled(settings.getEmailEnabled())
                .emailTo(settings.getEmailTo())
                .taxReportEmailTo(settings.getTaxReportEmailTo())
                .smtpHost(settings.getSmtpHost())
                .smtpPort(settings.getSmtpPort())
                .smtpUsername(settings.getSmtpUsername())
                .smtpPassword(mask(settings.getSmtpPassword()))
                .smtpSslEnabled(settings.getSmtpSslEnabled())
                .lineEnabled(settings.getLineEnabled())
                .lineBotToken(mask(settings.getLineBotToken()))
                .lineGroupId(settings.getLineGroupId())
                .slackEnabled(settings.getSlackEnabled())
                .slackWebhookUrl(maskWebhookUrl(settings.getSlackWebhookUrl()))
                .slackPurchaseWebhookUrl(maskWebhookUrl(settings.getSlackPurchaseWebhookUrl()))
                .slackSaleWebhookUrl(maskWebhookUrl(settings.getSlackSaleWebhookUrl()))
                .slackReportWebhookUrl(maskWebhookUrl(settings.getSlackReportWebhookUrl()))
                // V39: テンプレートは秘密ではないのでマスクしない。ただし
                // ここへの追加を忘れると GET が常に null を返し「保存の度に消える」壊れ方をする
                // （maskingDropsNoField テストが守っている）
                .slipTemplate(settings.getSlipTemplate())
                .slipItemTemplate(settings.getSlipItemTemplate())
                .emailHtmlEnabled(settings.getEmailHtmlEnabled())
                // V41: 売掛金リマインダ（テンプレートは秘密ではない。追加忘れ = 保存の度に消える）
                .receivableReminderEnabled(settings.getReceivableReminderEnabled())
                .receivableTemplate(settings.getReceivableTemplate())
                .receivableItemTemplate(settings.getReceivableItemTemplate())
                .autoNotifyOnCreate(settings.getAutoNotifyOnCreate())
                .updatedAt(settings.getUpdatedAt())
                .build();
        return masked;
    }

    private String mask(String value) {
        if (value == null || value.isEmpty()) return "";
        if (value.length() <= 8) return "********";
        return value.substring(0, 4) + "****" + value.substring(value.length() - 4);
    }

    /**
     * Slack Webhook URL の脱敏。
     *
     * <p>汎用 {@link #mask} を URL に当てると {@code http****Wxyz} になり、
     * どのワークスペース宛かも分からないうえシークレット末尾だけ晒すという
     * 中途半端な結果になる。Slack のシークレットは URL 最終セグメントに
     * 集中しているので、そこだけ隠して残りは残す:
     * {@code https://hooks.slack.com/services/T0XXX/B0YYY/****Wxyz}</p>
     *
     * <p>出力に {@code "****"} を含むので、保存側（NotificationSettingsService）の
     * 脱敏値検出はそのまま効く。</p>
     */
    private String maskWebhookUrl(String url) {
        if (url == null || url.isEmpty()) return "";
        int lastSlash = url.lastIndexOf('/');
        String secret = lastSlash >= 0 ? url.substring(lastSlash + 1) : "";
        // URL らしくない・末尾セグメントが短すぎる場合は汎用マスクに退避
        if (lastSlash < 0 || secret.length() <= 8) return mask(url);
        return url.substring(0, lastSlash + 1) + "****" + secret.substring(secret.length() - 4);
    }
}
