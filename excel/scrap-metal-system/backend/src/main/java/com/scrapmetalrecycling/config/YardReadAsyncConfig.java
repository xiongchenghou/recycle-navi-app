package com.scrapmetalrecycling.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

import java.util.concurrent.Executor;
import java.util.concurrent.ThreadPoolExecutor;

/**
 * 来場カメラのナンバー読み取りの実行スレッド。{@link IdDocumentAsyncConfig} と同じ作り。
 *
 * <p>4 本 —— 連写（2026-11-25）では 1 台の車が 80 秒ほどの間に 20 枚近く届き、1 枚 2〜4 秒かかる。
 * 1 本で順に読むと、F8／F9 の 40 秒に間に合わない。費用の上限は本数ではなく 1 日の枚数（{@code daily-cap}）で見る。
 * 身分証 OCR の列とは<b>分けてある</b>:
 * 車が続けて入った日に、客が iPad で読ませた身分証が車の列の後ろで待たされないように。</p>
 *
 * <p>列が溢れたら {@code AbortPolicy} が例外を投げ、{@code YardVehicleReadService} は
 * その 1 件を PENDING のまま残す（掃除が 1 分後に拾い直し、10 分を過ぎたら読まずに閉じる）。</p>
 */
@Configuration
public class YardReadAsyncConfig {

    @Bean(name = "yardPlateReadExecutor")
    public Executor yardPlateReadExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(4);
        executor.setMaxPoolSize(4);
        executor.setQueueCapacity(64);
        executor.setThreadNamePrefix("yard-plate-read-");
        executor.setRejectedExecutionHandler(new ThreadPoolExecutor.AbortPolicy());
        // 停止時は走っている 1 件だけ少し待つ。取りこぼしは起動後の掃除が拾う
        executor.setWaitForTasksToCompleteOnShutdown(true);
        executor.setAwaitTerminationSeconds(15);
        executor.setDaemon(true);
        executor.initialize();
        return executor;
    }

    /** 「看车牌」（人が待っている）。自動の来場の列の後ろで待たせない */
    @Bean(name = "yardPlateLookExecutor")
    public Executor yardPlateLookExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(4);
        executor.setMaxPoolSize(4);
        executor.setQueueCapacity(16);
        executor.setThreadNamePrefix("yard-plate-look-");
        executor.setRejectedExecutionHandler(new ThreadPoolExecutor.AbortPolicy());
        executor.setDaemon(true);
        executor.initialize();
        return executor;
    }
}
