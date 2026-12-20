package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipAuditLogMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.javamail.JavaMailSender;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Slack 訂正カードの送る／送らない（大王 2026-10-19 草稿 v1・RULINGS 99）。
 * 台帳の claim は「既に送信済み」を返すので HTTP へは出ない。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("Slack 訂正カード: 原カードが届いた伝票だけ・事件と版ごとのキー")
class NotificationServiceSlipCorrectionTest {
    @Mock JavaMailSender defaultMailSender;
    @Mock SlipMapper slipMapper;
    @Mock CustomerMapper customerMapper;
    @Mock NotificationSettingsService notificationSettingsService;
    @Mock CompanySettingsService companySettingsService;
    @Mock NotificationDeliveryLedgerService deliveryLedger;
    @Mock SlipAuditLogMapper slipAuditLogMapper;
    @Spy @InjectMocks NotificationService service;

    private static final LocalDateTime AT = LocalDateTime.of(2026, 10, 19, 19, 32);

    @BeforeEach
    void setUp() {
        lenient().when(notificationSettingsService.get()).thenReturn(NotificationSettings.builder()
                .id(1L).slackEnabled(true).slackWebhookUrl("https://hooks.slack.com/services/T0/B0/abcdefghijkl").build());
        NotificationDelivery sent = row("SENT");
        sent.setId(9L);
        lenient().when(deliveryLedger.claim(anyString(), anyString(), anyString(), any(), anyString(), any()))
                .thenReturn(new NotificationDeliveryLedgerService.Claim(false, sent));
        lenient().when(slipMapper.notifyDayProgress(anyString(), any(), any(), any(), anyLong()))
                .thenReturn(Map.of("cnt", 42, "amount", new BigDecimal("1665265"), "weight", BigDecimal.ZERO));
    }

    private static NotificationDelivery row(String status) {
        NotificationDelivery d = new NotificationDelivery();
        d.setStatus(status);
        return d;
    }

    private void cardSent(String key) {
        lenient().when(deliveryLedger.find(key, "SLACK")).thenReturn(row("SENT"));
    }

    private static SlipItemDTO item(String name, String net, String price, String amount) {
        SlipItemDTO it = new SlipItemDTO();
        it.setProductName(name);
        it.setNetWeight(new BigDecimal(net));
        it.setUnitPrice(new BigDecimal(price));
        it.setAmount(new BigDecimal(amount));
        return it;
    }

    private static SlipDTO slip(String total) {
        SlipDTO dto = new SlipDTO();
        dto.setId(42L);
        dto.setSlipNo(101565);
        dto.setStatus("PRINTED");
        dto.setSlipType("PURCHASE");
        dto.setCustomerName("架空 一郎");
        dto.setTotalAmount(new BigDecimal(total));
        dto.setTransactionDate(LocalDateTime.of(2026, 10, 19, 9, 0));
        dto.setPrintedAt(LocalDateTime.of(2026, 10, 19, 19, 9));
        dto.setItems(List.of(item("一本線", "82.0", "1490", "122180"), item("雑線", "7.5", "980", "7350")));
        return dto;
    }

    private ArgumentCaptor<String> claimed(String key, String type) {
        ArgumentCaptor<String> html = ArgumentCaptor.forClass(String.class);
        verify(deliveryLedger).claim(eq(key), eq(type), eq("SLACK"), any(), anyString(), html.capture());
        return html;
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.EnumSource(Kind.class)
    @DisplayName("🔴 テスト伝票は訂正カードも送らない（原カードが届いていても）・本物の伝票は同じ条件で送る")
    void testSlipNeverSendsCorrectionCard(Kind kind) {
        cardSent("SLIP_CREATED:42");
        cardSent("SLIP_CREATED:42:P0");
        SlipDTO test = slip("129530");
        test.setIsTest(true);

        service.notifySlipCorrectionAfterCommit(kind, test, "佐藤", "テスト");

        verify(service, never()).deliverSlipCorrection(any(), any(), any(), any(), any());
        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());

        // 対照: 同じ中身で本物の伝票なら、送る処理まで進む（上の never が「そもそも届かない」で緑になっていない証拠）
        SlipDTO real = slip("129530");
        real.setIsTest(false);
        service.notifySlipCorrectionAfterCommit(kind, real, "佐藤", "テスト");
        verify(service).deliverSlipCorrection(eq(kind), eq(real), eq("佐藤"), any(), eq("テスト"));
    }

    @Test
    @DisplayName("作廃: 原カードが SENT なら SLIP_CORRECTION:VOID:id:版 で赤いカード（理由・操作人つき）")
    void voidAfterSentCard() {
        cardSent("SLIP_CREATED:42");

        assertThat(service.deliverSlipCorrection(Kind.VOID, slip("129530"), "佐藤", AT, "重量の打ち間違い")).isTrue();

        String html = claimed("SLIP_CORRECTION:VOID:42:0", "SLIP_CORRECTION").getValue();
        assertThat(html).contains("【作廃】買取 ¥129,530").contains("#e01e3c").contains("理由：重量の打ち間違い")
                .contains("佐藤").contains("訂正後 本日 第 42 件");
    }

    @Test
    @DisplayName("🔴 原カードが届いていない（無い・FAILED・IN_PROGRESS）なら送らない")
    void noCardNoCorrection() {
        when(deliveryLedger.find("SLIP_CREATED:42", "SLACK")).thenReturn(null, row("FAILED"), row("IN_PROGRESS"));
        for (int i = 0; i < 3; i++) service.deliverSlipCorrection(Kind.VOID, slip("129530"), "佐藤", AT, null);
        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());
    }

    @Test
    @DisplayName("印刷取消: 自分の監査行が入った後に数えるので、取り消した版は 1 つ前")
    void cancelPrintRefersToPreviousGeneration() {
        when(slipAuditLogMapper.countByAction(42L, "CANCEL_PRINT")).thenReturn(1);
        cardSent("SLIP_CREATED:42");

        service.deliverSlipCorrection(Kind.CANCEL_PRINT, slip("86400"), "鈴木", AT, null);

        assertThat(claimed("SLIP_CORRECTION:CANCEL_PRINT:42:0", "SLIP_CORRECTION").getValue())
                .contains("【印刷取消】買取 ¥86,400").contains("累計から ¥86,400 を外しました");
    }

    @Test
    @DisplayName("🔴 印刷取消: 古い版（P0）のカードが届いていても、取り消したこの版（P1）が届いていなければ送らない（A 変異 cpany）")
    void cancelPrintNeedsTheCancelledVersionCard() {
        when(slipAuditLogMapper.countByAction(42L, "CANCEL_PRINT")).thenReturn(2);
        cardSent("SLIP_CREATED:42");
        when(deliveryLedger.find("SLIP_CREATED:42:P1", "SLACK")).thenReturn(row("FAILED"));

        service.deliverSlipCorrection(Kind.CANCEL_PRINT, slip("86400"), "鈴木", AT, null);

        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());
    }

    @Test
    @DisplayName("削除: 同じ版の作廃カードが届いていれば送らない（金額はもう引いてある）")
    void deleteSkippedWhenVoidCardSent() {
        cardSent("SLIP_CREATED:42");
        cardSent("SLIP_CORRECTION:VOID:42:0");

        service.deliverSlipCorrection(Kind.DELETE, slip("129530"), "管理者", AT, null);

        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());
    }

    @Test
    @DisplayName("削除: 作廃カードが無い（機能前に作廃した等）なら削除カードを送る")
    void deleteSentWhenNoVoidCard() {
        cardSent("SLIP_CREATED:42");

        service.deliverSlipCorrection(Kind.DELETE, slip("129530"), "管理者", AT, "二重入力");

        assertThat(claimed("SLIP_CORRECTION:DELETE:42:0", "SLIP_CORRECTION").getValue()).contains("【削除】買取 ¥129,530");
    }

    @Test
    @DisplayName("🔴 101565 の流れ: 印刷取消 → 作廃 → 削除。P1 は無くても P0 が届いていれば作廃カードは出る・削除はその後で黙る")
    void cancelThenVoidThenDelete() {
        when(slipAuditLogMapper.countByAction(42L, "CANCEL_PRINT")).thenReturn(1);
        cardSent("SLIP_CREATED:42");

        service.deliverSlipCorrection(Kind.VOID, slip("129530"), "佐藤", AT, "二重入力");
        assertThat(claimed("SLIP_CORRECTION:VOID:42:1", "SLIP_CORRECTION").getValue()).contains("【作廃】");

        cardSent("SLIP_CORRECTION:VOID:42:1");
        service.deliverSlipCorrection(Kind.DELETE, slip("129530"), "管理者", AT, null);
        verify(deliveryLedger, never()).claim(eq("SLIP_CORRECTION:DELETE:42:1"), anyString(), anyString(), any(), anyString(), any());
    }

    @Test
    @DisplayName("🔴 作廃を復元して印刷済みへ戻したら ♻️ 復元カード（大王 10-19）・もう一度作廃すれば別キーで作廃カード")
    void restoreThenVoidAgain() {
        cardSent("SLIP_CREATED:42");
        cardSent("SLIP_CORRECTION:VOID:42:0");
        when(slipAuditLogMapper.countByAction(42L, "RESTORE")).thenReturn(1);

        service.deliverSlipCorrection(Kind.RESTORE, slip("129530"), "佐藤", AT, null);
        assertThat(claimed("SLIP_CORRECTION:RESTORE:42:0:R1", "SLIP_CORRECTION").getValue())
                .contains("【復元】買取 ¥129,530").contains("累計に ¥129,530 を戻しました");

        service.deliverSlipCorrection(Kind.VOID, slip("129530"), "佐藤", AT, null);
        claimed("SLIP_CORRECTION:VOID:42:0:R1", "SLIP_CORRECTION");
    }

    @Test
    @DisplayName("復元: 戻した作廃のカードが無い・未印刷へ戻った なら送らない")
    void restoreSkipped() {
        cardSent("SLIP_CREATED:42");
        when(slipAuditLogMapper.countByAction(42L, "RESTORE")).thenReturn(1);
        service.deliverSlipCorrection(Kind.RESTORE, slip("129530"), "佐藤", AT, null);   // 作廃カードが無い

        cardSent("SLIP_CORRECTION:VOID:42:0");
        SlipDTO saved = slip("129530");
        saved.setStatus("SAVED");
        service.deliverSlipCorrection(Kind.RESTORE, saved, "佐藤", AT, null);            // 未印刷へ戻った

        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());
    }

    @Test
    @DisplayName("取消が 2 回あっても、どの版のカードも届いていなければ作廃カードは出ない")
    void noVersionSentNoVoidCard() {
        when(slipAuditLogMapper.countByAction(42L, "CANCEL_PRINT")).thenReturn(2);
        service.deliverSlipCorrection(Kind.VOID, slip("129530"), "佐藤", AT, null);
        verify(deliveryLedger).find("SLIP_CREATED:42", "SLACK");
        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());
    }

    @Test
    @DisplayName("🔴 印刷し直した伝票カードは版ごとのキー（SLIP_CREATED:id:P1）—— 固定キーでは 2 枚目が落ちる")
    void reprintUsesVersionedKey() {
        when(slipAuditLogMapper.countByAction(42L, "CANCEL_PRINT")).thenReturn(1);

        service.notifySlipPrinted(slip("129530"));

        assertThat(claimed("SLIP_CREATED:42:P1", "SLIP_CREATED").getValue()).doesNotContain("訂正");
    }

    @Test
    @DisplayName("印刷し直しで金額・明細が変わり前のカードが届いていれば「✏️ 訂正 旧 → 新」")
    void reprintWithChangesBecomesEditCard() {
        when(slipAuditLogMapper.countByAction(42L, "CANCEL_PRINT")).thenReturn(1);
        cardSent("SLIP_CREATED:42");
        when(slipAuditLogMapper.latestOldData(42L, "CANCEL_PRINT")).thenReturn("""
                {"id":42,"slipNo":101565,"slipType":"PURCHASE","totalAmount":129530,"printedAt":"2026-10-19T11:20:00",
                 "unknownEntityField":1,
                 "items":[{"productName":"一本線","netWeight":82.0,"unitPrice":1490,"amount":122180,"slipId":42},
                          {"productName":"雑線","netWeight":7.5,"unitPrice":980,"amount":7350}]}""");
        SlipDTO now = slip("118180");
        now.setItems(List.of(item("一本線", "74.5", "1490", "111005"), item("真鍮 ナマコ", "0.5", "350", "175")));

        service.notifySlipPrinted(now);

        assertThat(claimed("SLIP_CREATED:42:P1", "SLIP_CREATED").getValue())
                .contains("【訂正】買取 ¥129,530→¥118,180").contains("🔁 一本線").contains("➖ 雑線").contains("➕ 真鍮 ナマコ")
                .contains("原カード 10/19 11:20");
    }

    @Test
    @DisplayName("印刷し直しで中身が同じなら普通のカード")
    void reprintUnchangedIsNormalCard() {
        when(slipAuditLogMapper.countByAction(42L, "CANCEL_PRINT")).thenReturn(1);
        cardSent("SLIP_CREATED:42");
        when(slipAuditLogMapper.latestOldData(42L, "CANCEL_PRINT")).thenReturn("""
                {"totalAmount":129530,"items":[{"productName":"一本線","netWeight":82.0,"unitPrice":1490,"amount":122180},
                 {"productName":"雑線","netWeight":7.5,"unitPrice":980,"amount":7350}],"remarks":"備考だけ変えた"}""");

        service.notifySlipPrinted(slip("129530"));

        assertThat(claimed("SLIP_CREATED:42:P1", "SLIP_CREATED").getValue()).doesNotContain("訂正");
    }

    @Test
    @DisplayName("🔴 監査行は本番と同じ Jackson 設定（ISO 時刻）で書いた Slip エンティティ —— それを読めること")
    void readsAuditRowWrittenLikeProduction() throws Exception {
        var springLike = new com.fasterxml.jackson.databind.ObjectMapper()
                .registerModule(new com.fasterxml.jackson.datatype.jsr310.JavaTimeModule())
                .disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .setSerializationInclusion(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL);
        com.scrapmetalrecycling.entity.SlipItem it = new com.scrapmetalrecycling.entity.SlipItem();
        it.setProductName("一本線");
        it.setNetWeight(new BigDecimal("82.0"));
        it.setUnitPrice(new BigDecimal("1490"));
        it.setAmount(new BigDecimal("122180"));
        com.scrapmetalrecycling.entity.Slip old = com.scrapmetalrecycling.entity.Slip.builder()
                .id(42L).slipType("PURCHASE").totalAmount(new BigDecimal("122180")).paymentMethod("CASH")
                .printedAt(LocalDateTime.of(2026, 10, 19, 11, 20, 5))
                .continuationOfSlipId(41L).splitGroupKey(java.util.UUID.fromString("0f8e2a5c-3b1d-4e6f-9a7b-2c4d6e8f0a1b"))
                .items(new java.util.ArrayList<>(List.of(it))).build();

        SlipDTO before = NotificationService.beforeFromAudit(springLike.writeValueAsString(old));

        assertThat(before.getPrintedAt()).isEqualTo(LocalDateTime.of(2026, 10, 19, 11, 20, 5));
        assertThat(before.getContinuationOfSlipId()).isEqualTo(41L);
        assertThat(before.getSplitGroupKey()).isEqualTo(java.util.UUID.fromString("0f8e2a5c-3b1d-4e6f-9a7b-2c4d6e8f0a1b"));
        assertThat(before.getTotalAmount()).isEqualByComparingTo("122180");
        assertThat(before.getItems()).singleElement().satisfies(i -> {
            assertThat(i.getProductName()).isEqualTo("一本線");
            assertThat(i.getNetWeight()).isEqualByComparingTo("82.0");
            assertThat(i.getAmount()).isEqualByComparingTo("122180");
        });
    }

    @Test
    @DisplayName("テスト伝票は訂正カードも送らない")
    void testSlipNeverSends() {
        SlipDTO s = slip("129530");
        s.setIsTest(true);
        service.notifySlipCorrectionAfterCommit(Kind.VOID, s, "佐藤", null);
        verify(deliveryLedger, never()).find(anyString(), anyString());
    }
}
