---
name: notification-config
description: >
  メール通知（Gmail SMTP）とLINE通知（Bot API）の設定・修正。
  通知テンプレート変更、送信条件、有効/無効切替。
  Use when: 通知, メール, LINE, email, notification, Gmail, SMTP,
  LINE Bot, 通知設定, 通知内容変更.
---

# 通知設定

## 対象ファイル

| ファイル | 役割 |
|---------|------|
| `backend/.../service/NotificationService.java` | 通知ロジック（Email + LINE） |
| `backend/src/main/resources/application.properties` | 設定値（有効/無効 + 認証情報） |
| `backend/.../controller/NotificationController.java` | 通知状態API |

## 設定（application.properties）

### Gmail SMTP
```properties
app.notification.email.enabled=false          # true で有効化
spring.mail.host=smtp.gmail.com
spring.mail.port=587
spring.mail.username=your@gmail.com           # Gmailアドレス
spring.mail.password=xxxx-xxxx-xxxx-xxxx      # アプリパスワード（2段階認証必須）
spring.mail.properties.mail.smtp.auth=true
spring.mail.properties.mail.smtp.starttls.enable=true
app.notification.email.to=recipient@example.com  # 送信先
```

### LINE Bot API
```properties
app.notification.line.enabled=false            # true で有効化
app.notification.line.bot-token=your-bot-token  # LINE Bot トークン
app.notification.line.group-id=your-group-id    # 送信先グループID
```

## 通知タイミング

伝票作成時（`SlipService.createSlip()`）に自動実行:
1. 伝票をDBに保存
2. `NotificationService.sendSlipNotification(slip)` を呼び出し
3. Email有効 → Gmail送信
4. LINE有効 → LINE Bot API送信
5. どちらも `enabled=false` なら何もしない

## 通知メッセージ変更

`NotificationService.java` の `buildSlipMessage()` メソッド:

```java
private String buildSlipMessage(Slip slip, List<SlipItem> items) {
    StringBuilder sb = new StringBuilder();
    sb.append("【仕入伝票】\n");
    sb.append("伝票No: ").append(slip.getSlipNo()).append("\n");
    sb.append("顧客: ").append(slip.getCustomerName()).append("\n");
    sb.append("金額: ¥").append(formatNumber(slip.getTotalAmount())).append("\n");
    // 品目明細
    for (SlipItem item : items) {
        sb.append("  ").append(item.getProductName())
           .append(" ").append(item.getNetWeight()).append("kg")
           .append(" ¥").append(formatNumber(item.getAmount())).append("\n");
    }
    return sb.toString();
}
```

## LINE Bot API 仕様

```java
// HttpClient で直接送信（ライブラリ不使用）
HttpRequest request = HttpRequest.newBuilder()
    .uri(URI.create("https://api.line.me/v2/bot/message/push"))
    .header("Authorization", "Bearer " + botToken)
    .header("Content-Type", "application/json")
    .POST(HttpRequest.BodyPublishers.ofString(jsonBody))
    .build();
```

## トラブルシューティング

| 問題 | 確認事項 |
|------|---------|
| メールが届かない | `email.enabled=true` 確認、Gmailアプリパスワード確認 |
| LINE通知来ない | `line.enabled=true`、Bot Token有効期限、グループIDが正しいか |
| 伝票保存は成功するが通知エラー | 通知は非同期 — ログでエラー確認 |
| テスト環境で通知したくない | `enabled=false` のまま（デフォルト） |

## API

```
GET /api/notifications/status
→ { "emailEnabled": false, "lineEnabled": false }
```
