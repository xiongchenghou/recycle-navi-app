package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.service.NotificationSettingsService;
import com.scrapmetalrecycling.service.ReceivableReminderService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("税理士送付先 HTTP 契約")
class NotificationSettingsTaxReportRecipientHttpTest {

    private NotificationSettingsService settingsService;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        settingsService = Mockito.mock(NotificationSettingsService.class);
        NotificationSettingsController controller = new NotificationSettingsController(
                settingsService,
                Mockito.mock(NotificationService.class),
                Mockito.mock(ReceivableReminderService.class),
                Mockito.mock(com.scrapmetalrecycling.service.NotificationDeliveryLedgerService.class));
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("管理者画面は現在の税理士専用宛先を取得できる")
    void getsDedicatedRecipient() throws Exception {
        when(settingsService.get()).thenReturn(NotificationSettings.builder()
                .emailTo("admin@example.test")
                .taxReportEmailTo("accountant@example.jp")
                .build());

        mvc.perform(get("/notification-settings/tax-report-recipient"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("accountant@example.jp"));
    }

    @Test
    @DisplayName("保存APIは専用サービスへ渡し、整形後の宛先を返す")
    void savesDedicatedRecipient() throws Exception {
        when(settingsService.saveTaxReportRecipient(" accountant@example.jp "))
                .thenReturn(NotificationSettings.builder()
                        .taxReportEmailTo("accountant@example.jp")
                        .build());

        mvc.perform(put("/notification-settings/tax-report-recipient")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":" accountant@example.jp "}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("accountant@example.jp"));

        verify(settingsService).saveTaxReportRecipient(" accountant@example.jp ");
    }

    @Test
    @DisplayName("取得と保存はいずれもADMIN限定")
    void endpointsRemainAdminOnly() throws Exception {
        RequireRole getRole = NotificationSettingsController.class
                .getDeclaredMethod("getTaxReportRecipient")
                .getAnnotation(RequireRole.class);
        RequireRole saveRole = NotificationSettingsController.class
                .getDeclaredMethod("saveTaxReportRecipient",
                        NotificationSettingsController.TaxReportRecipientRequest.class)
                .getAnnotation(RequireRole.class);

        assertThat(getRole).isNotNull();
        assertThat(getRole.value()).containsExactly("ADMIN");
        assertThat(saveRole).isNotNull();
        assertThat(saveRole.value()).containsExactly("ADMIN");
    }
}
