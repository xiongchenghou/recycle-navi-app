package com.scrapmetalrecycling.service;

import java.util.Arrays;
import java.util.Optional;
import java.util.Set;

/**
 * 店舗アプリ（V212〔仮番〕・大王 2026-11-11）が動かせるモジュールの一覧。<b>ここが唯一の出どころ</b>。
 *
 * <p>DB には CHECK を置かない（{@code store_agent_settings.modules} は JSONB・租約の {@code module} は文字列）。
 * 新しい代理を足すときは、ここに 1 行足すだけで移行が要らない（大王 11-12「将来还有新的代理怎么办」）。</p>
 *
 * <p>{@code settings} は画面から入れてよい設定の名前（白名単・それ以外は 400）。
 * {@code secrets} は暗証番号の名前 —— こちらは {@code store_agent_secrets} に暗号文だけを置き、
 * 画面・管理 API には「設定済みか」しか返さない（裁定①）。名前は第 2・3 期で代理を移すときに増やしてよい。</p>
 */
public enum StoreAgentModule {

    /**
     * 打印・扫描（今の scanner-agent をそのまま動かす）。🔴 正式の後端につなぐのは 1 台だけ（裁定 34）—— 租約で止める。
     * 設定名は scanner-agent の .env と 1 対 1（{@code store-agent/src/modules/printScan.ts} が写す）。
     * 解像度・色は既存の後端の配信（{@code ScannerAgentConfigurationService}）のまま
     */
    PRINT_SCAN(Set.of("scanBackend", "scannerUrl", "wiaDeviceName", "wiaDeviceId", "printBackend", "printerIppUrl",
            "windowsPrinterName", "slipPrinterIppUrl", "slipPrinterName", "slipPrintMediaSource"), Set.of()),
    /** 来場カメラ（今の camera-agent の yard 側）。入口・大秤の通道番号 */
    YARD(Set.of("nvrBase", "nvrUser", "gateChannel", "workChannel", "maxPerHour"), Set.of("nvrPassword")),
    /** 監視カメラ（今の camera-agent の録画・中継側） */
    CAMERA(Set.of("nvrBase", "nvrUser", "ptzUser", "storeDir", "retentionDays", "maxStoreMb"),
            Set.of("nvrPassword", "ptzPassword")),
    /** 秤（今の scale-agent の Windows 版）。樹莓派の秤は今のまま（裁定③） */
    SCALE(Set.of("scales", "smallPort", "smallBaud", "truckPort", "truckBaud"), Set.of());

    private final Set<String> settings;
    private final Set<String> secrets;

    StoreAgentModule(Set<String> settings, Set<String> secrets) {
        this.settings = settings;
        this.secrets = secrets;
    }

    public Set<String> settings() {
        return settings;
    }

    public Set<String> secrets() {
        return secrets;
    }

    /** 名前から引く（大小文字は区別する・知らない名前は empty） */
    public static Optional<StoreAgentModule> of(String name) {
        if (name == null) return Optional.empty();
        return Arrays.stream(values()).filter(m -> m.name().equals(name)).findFirst();
    }
}
