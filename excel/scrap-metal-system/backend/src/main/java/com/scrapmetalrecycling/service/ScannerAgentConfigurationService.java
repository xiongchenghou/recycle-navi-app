package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ScannerAgentConfigurationDTO;
import com.scrapmetalrecycling.dto.ScannerAgentConfigurationUpdateRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class ScannerAgentConfigurationService {

    private static final Set<Integer> ALLOWED_DPI = Set.of(200, 300, 600);
    private static final Set<String> ALLOWED_PRINT_COLOR = Set.of("color", "monochrome");

    private final JdbcTemplate jdbc;

    @Value("${app.scanner-agent.offline-after-seconds:30}")
    private int offlineAfterSeconds;

    @Transactional(readOnly = true)
    public ScannerAgentConfigurationDTO get() {
        return load();
    }

    @Transactional
    public ScannerAgentConfigurationDTO save(ScannerAgentConfigurationUpdateRequest request) {
        if (request == null || request.scanDpi() == null || request.printColorMode() == null) {
            throw new IllegalArgumentException("スキャナー設定が不足しています");
        }
        int dpi = request.scanDpi();
        String color = request.printColorMode().trim().toLowerCase(Locale.ROOT);
        if (!ALLOWED_DPI.contains(dpi)) {
            throw new IllegalArgumentException("解像度は200、300、600dpiから選んでください");
        }
        if (!ALLOWED_PRINT_COLOR.contains(color)) {
            throw new IllegalArgumentException("印刷色はcolorまたはmonochromeを指定してください");
        }

        LocalDateTime now = LocalDateTime.now();
        jdbc.update("UPDATE scanner_agent_config SET scan_dpi = ?, print_color_mode = ?, "
                        + "config_version = config_version + 1, updated_at = ? "
                        + "WHERE id = 1 AND (scan_dpi <> ? OR print_color_mode <> ?)",
                dpi, color, now, dpi, color);
        return load();
    }

    @Transactional(readOnly = true)
    public AgentConfiguration agentConfiguration() {
        ScannerAgentConfigurationDTO row = load();
        return new AgentConfiguration(row.version(), row.scanDpi(), row.printColorMode());
    }

    private ScannerAgentConfigurationDTO load() {
        List<ScannerAgentConfigurationDTO> rows = jdbc.query(
                "SELECT c.scan_dpi, c.print_color_mode, c.config_version, c.updated_at, "
                        + "h.scanner_status, h.agent_version, h.scanner_model, h.last_seen_at, "
                        + "h.remote_config_supported, h.applied_config_version, h.config_error "
                        + "FROM scanner_agent_config c LEFT JOIN scanner_agent_heartbeat h ON h.id = 1 "
                        + "WHERE c.id = 1",
                (rs, n) -> {
                    LocalDateTime seen = rs.getObject("last_seen_at", LocalDateTime.class);
                    boolean online = seen != null
                            && seen.isAfter(LocalDateTime.now().minusSeconds(offlineAfterSeconds));
                    return new ScannerAgentConfigurationDTO(
                            rs.getInt("scan_dpi"), rs.getString("print_color_mode"),
                            rs.getLong("config_version"),
                            rs.getObject("updated_at", LocalDateTime.class), online,
                            rs.getString("scanner_status"), rs.getString("agent_version"),
                            rs.getString("scanner_model"), rs.getBoolean("remote_config_supported"),
                            rs.getObject("applied_config_version", Long.class),
                            rs.getString("config_error"));
                });
        if (rows.isEmpty()) {
            throw new IllegalStateException("スキャナー設定の初期行がありません");
        }
        return rows.getFirst();
    }

    /** 共有鍵チャネルに載せる、個人情報も接続先も含まない小さな契約。 */
    public record AgentConfiguration(long version, int scanDpi, String printColorMode) {
    }
}
