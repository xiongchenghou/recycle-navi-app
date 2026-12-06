package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ScannerAgentConfigurationDTO;
import com.scrapmetalrecycling.dto.ScannerAgentConfigurationUpdateRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ScannerAgentConfigurationServiceTest {

    @Mock JdbcTemplate jdbc;
    private ScannerAgentConfigurationService service;

    @BeforeEach
    void setUp() {
        service = new ScannerAgentConfigurationService(jdbc);
    }

    @Test
    void rejectsValuesOutsideTheDeliberateSmallChoiceSet() {
        assertThatThrownBy(() -> service.save(new ScannerAgentConfigurationUpdateRequest(1200, "color")))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.save(new ScannerAgentConfigurationUpdateRequest(300, "sepia")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @SuppressWarnings("unchecked")
    @Test
    void updatesOnlyWhenAValueChangedSoRepeatedSaveDoesNotCreateAFalsePendingVersion() {
        ScannerAgentConfigurationDTO returned = new ScannerAgentConfigurationDTO(
                600, "monochrome", 8L, LocalDateTime.now(), true,
                "READY", "1.1.0", "EPSON", true, 7L, null);
        when(jdbc.query(anyString(), any(RowMapper.class))).thenReturn(List.of(returned));

        assertThat(service.save(new ScannerAgentConfigurationUpdateRequest(600, "MONOCHROME")))
                .isSameAs(returned);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(sql.capture(), any(), any(), any(), any(), any());
        assertThat(sql.getValue())
                .contains("config_version = config_version + 1")
                .contains("WHERE id = 1 AND (scan_dpi <> ? OR print_color_mode <> ?)");
    }
}
