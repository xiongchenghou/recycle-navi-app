package com.scrapmetalrecycling.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

import java.util.concurrent.Executor;
import java.util.concurrent.ThreadPoolExecutor;

/**
 * 身分証 OCR の実行スレッド（V74）。{@link PriceCenterAsyncConfig} と同じ作り。
 *
 * <p>1 本だけにしてあるのは、外部 API の呼び出しに順番待ちの列を作りたいから ——
 * 同時に何十枚も投げても速くならず、失敗したときに何が起きたか追えなくなるだけ。
 * 列が溢れたら {@code AbortPolicy} が例外を投げ、{@code IdDocumentOcrService} が
 * それを受けて {@code FAILED} として記録する（黙って捨てない）。</p>
 */
@Configuration
public class IdDocumentAsyncConfig {

    @Bean(name = "idDocumentOcrExecutor")
    public Executor idDocumentOcrExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(1);
        executor.setMaxPoolSize(1);
        executor.setQueueCapacity(8);
        executor.setThreadNamePrefix("id-document-ocr-");
        executor.setRejectedExecutionHandler(new ThreadPoolExecutor.AbortPolicy());
        // 🔴 <b>停止時に走っているものを少しだけ待つ。</b> 既定（false）は列を捨てて
        //    走行中を割り込むので、配布のたびに写しが {@code PENDING} のまま取り残される
        //    ——「読み取り中」の表示が永久に消えず、しかも誰にも気づけない。
        //    ⚠️ 待ちは 15 秒で頭打ちにし、スレッドは daemon にする。ここを無制限にすると
        //    列に 8 枚並んでいる日の配布が数分止まり、健康検査ごと巻き込む。
        //    取りこぼしは IdDocumentOcrService.sweepStalled() が起動後に拾い直す
        //    —— <b>待ちは事故を減らすだけで、直すのは掃除のほう</b>。
        executor.setWaitForTasksToCompleteOnShutdown(true);
        executor.setAwaitTerminationSeconds(15);
        executor.setDaemon(true);
        executor.initialize();
        return executor;
    }
}
