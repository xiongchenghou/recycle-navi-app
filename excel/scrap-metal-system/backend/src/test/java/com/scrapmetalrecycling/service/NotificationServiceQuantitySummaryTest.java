package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.javamail.JavaMailSender;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("伝票通知の単位別数量")
class NotificationServiceQuantitySummaryTest {

    @Mock JavaMailSender mailSender;
    @Mock SlipMapper slipMapper;
    @Mock CustomerMapper customerMapper;
    @Mock NotificationSettingsService settingsService;
    @Mock CompanySettingsService companySettingsService;
    @InjectMocks NotificationService service;

    private void useDefaultTemplate() {
        NotificationSettings settings = new NotificationSettings();
        settings.setId(1L);
        when(settingsService.get()).thenReturn(settings);
    }

    @Test
    @DisplayName("kg と本を加算せず、保存済みの旧 kg 接尾辞も重複させない")
    void separatesRecordedUnitsInTextAndEmail() {
        useDefaultTemplate();
        SlipDTO slip = new SlipDTO();
        slip.setSlipNo(91001);
        slip.setCustomerName("単位確認商店");
        slip.setTransactionDate(LocalDateTime.of(2026, 9, 7, 9, 30));
        slip.setTotalNetWeight(new BigDecimal("162"));
        slip.setTotalAmount(new BigDecimal("80100"));
        slip.setItems(List.of(
                item("銅", "160", "kg"),
                item("タイヤ", "2", "本")
        ));

        assertThat(service.buildSlipMessagePublic(slip))
                .contains("正味総数量：*160 kg · 2 本*")
                .doesNotContain("162.0kg")
                .doesNotContain("本kg");
        assertThat(service.buildSlipEmailHtml(slip))
                .contains("正味総数量")
                .contains("<td>160 kg · 2 本</td>")
                .doesNotContain("162.0 kg");
    }

    @Test
    @DisplayName("🔴 旧テンプレに {環境} が残っていても環境名も字面も出さない（大王 10-18「绝对不要再标」）")
    void envPlaceholderRendersEmpty() {
        NotificationSettings settings = new NotificationSettings();
        settings.setId(1L);
        settings.setSlipTemplate("No.{伝票番号} [{環境}]");
        when(settingsService.get()).thenReturn(settings);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "envLabel", "Web-Prod");
        SlipDTO slip = new SlipDTO();
        slip.setSlipNo(91002);
        slip.setTransactionDate(LocalDateTime.of(2026, 10, 18, 9, 30));
        slip.setTotalAmount(BigDecimal.ONE);

        assertThat(service.buildSlipMessagePublic(slip)).contains("No.91002").doesNotContain("Web-Prod", "{環境}");
    }

    @Test
    @DisplayName("単位は kg か 本 のみ: 空の単位は kg、品名にタイヤは 本（「単位不明」の第三類は無い・大王 2026-10-09）")
    void emptyUnitIsKgAndTireIsHon() {
        SlipDTO slip = new SlipDTO();
        slip.setItems(List.of(item("旧明細", "12.5", null), item("廃タイヤ", "3", "  "), item("鉄", "7.5", "kg")));

        assertThat(NotificationService.quantitySummary(slip)).isEqualTo("20 kg · 3 本");
    }

    private static SlipItemDTO item(String name, String quantity, String unit) {
        SlipItemDTO item = new SlipItemDTO();
        item.setProductName(name);
        item.setNetWeight(new BigDecimal(quantity));
        item.setUnit(unit);
        item.setUnitPrice(BigDecimal.ONE);
        item.setAmount(new BigDecimal(quantity));
        return item;
    }
}
