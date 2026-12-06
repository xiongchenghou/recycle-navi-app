package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CompanyNavigationDefaultsDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CompanySettingsNavigationDefaultsTest {

    private final CompanySettingsMapper mapper = mock(CompanySettingsMapper.class);
    private final CompanySettingsService service = new CompanySettingsService(mapper, new ObjectMapper());

    @Test
    void readsSharedDesktopAndMobileOrdersWithoutCompanyImages() {
        CompanySettings settings = CompanySettings.builder()
                .defaultNavOrderJson("[\"/cash\",\"/history\",\"/cash\"]")
                .defaultMobileNavOrderJson("[\"/customers\",\"/history\"]")
                .build();
        when(mapper.selectList(null)).thenReturn(List.of(settings));

        CompanyNavigationDefaultsDTO result = service.getNavigationDefaults();

        assertThat(result.order()).containsExactly("/cash", "/history");
        assertThat(result.mobileOrder()).containsExactly("/customers", "/history");
    }

    @Test
    void savesOnlyTheTwoSharedOrdersOnTheExistingCompanyRow() throws Exception {
        CompanySettings settings = CompanySettings.builder()
                .id(1L)
                .companyName("仁和商事株式会社")
                .stampImage("data:image/png;base64,kept")
                .build();
        when(mapper.selectList(null)).thenReturn(List.of(settings));
        when(mapper.updateById(any(CompanySettings.class))).thenReturn(1);

        CompanyNavigationDefaultsDTO result = service.saveNavigationDefaults(
                new CompanyNavigationDefaultsDTO(
                        List.of("/cash", "/history"),
                        List.of("/customers", "/history")));

        assertThat(result.order()).containsExactly("/cash", "/history");
        assertThat(settings.getCompanyName()).isEqualTo("仁和商事株式会社");
        assertThat(settings.getStampImage()).isEqualTo("data:image/png;base64,kept");
        assertThat(new ObjectMapper().readValue(settings.getDefaultNavOrderJson(), String[].class))
                .containsExactly("/cash", "/history");
        verify(mapper).updateById(settings);
    }

    @Test
    void rejectsValuesThatAreNotApplicationRoutes() {
        when(mapper.selectList(null)).thenReturn(List.of(CompanySettings.builder().id(1L).build()));

        assertThatThrownBy(() -> service.saveNavigationDefaults(
                new CompanyNavigationDefaultsDTO(List.of("dashboard"), List.of("/history"))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void legacyCompanySaveKeepsNavigationDefaultsWhenOldClientOmitsThem() {
        CompanySettings existing = CompanySettings.builder()
                .id(1L)
                .defaultNavOrderJson("[\"/cash\"]")
                .defaultMobileNavOrderJson("[\"/customers\"]")
                .webPrimarySince(LocalDate.of(2026, 9, 8))
                .build();
        CompanySettings oldClientPayload = CompanySettings.builder().companyName("更新後").build();
        when(mapper.selectList(null)).thenReturn(List.of(existing));

        service.save(oldClientPayload);

        assertThat(oldClientPayload.getDefaultNavOrderJson()).isEqualTo("[\"/cash\"]");
        assertThat(oldClientPayload.getDefaultMobileNavOrderJson()).isEqualTo("[\"/customers\"]");
        assertThat(oldClientPayload.getWebPrimarySince()).isEqualTo(LocalDate.of(2026, 9, 8));
        verify(mapper).updateById(oldClientPayload);
    }
}
