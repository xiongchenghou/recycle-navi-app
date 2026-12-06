package com.scrapmetalrecycling.dto;

import java.time.LocalDateTime;

/** 管理画面に返す設定と、代理が実際に適用した状態。 */
public record ScannerAgentConfigurationDTO(
        int scanDpi,
        String printColorMode,
        long version,
        LocalDateTime updatedAt,
        boolean agentOnline,
        String agentStatus,
        String agentVersion,
        String scannerModel,
        boolean remoteConfigSupported,
        Long appliedVersion,
        String configError) {
}
