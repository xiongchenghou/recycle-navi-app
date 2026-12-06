package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 正常な Web 改価の入口 —— 受控全体価格版本（{@code controlled_price_state.global_price_version}）の递增と、
 * COMMIT 後の 18 草稿の自動刷新。
 *
 * <p>旧 {@code ExcelEmergencyModeService} から、Excel 紧急モードと関係の無い 2 つだけを残したもの。
 * Excel 紧急モード（423 の二重書き門・一次性 grant・Excel 価格取込・毎時提醒・全画面の赤い横幅）は
 * 2026-10-23 に機能ごと撤去した（大王裁定・2026-08-22 D2「Excel 緊急取込は全削除」の実施）。
 * 表（{@code excel_emergency_mode} ほか）は 2026-09-18 の裁定どおり残す —— DROP は不可逆なので。</p>
 *
 * <p>id=1 の単一行 UPDATE が行ロックを兼ねるので、並行する改価はここで直列化される。</p>
 */
@Service
public class PriceWriteGateService {

    private final JdbcTemplate jdbc;

    private final PublicPriceDraftService drafts;

    public PriceWriteGateService(JdbcTemplate jdbc, PublicPriceDraftService drafts) {
        this.jdbc = jdbc;
        this.drafts = drafts;
    }

    /**
     * 正常な Web 改価（単品・一括・価格センター）の事務の最初に呼ぶ。
     *
     * @return 递增後の受控 60 全体価格版本
     */
    @Transactional
    public long beginNormalWebPriceWrite() {
        scheduleDraftRefreshAfterCommit();
        return bumpGlobalPriceVersion();
    }

    /**
     * 正常改価が COMMIT したら完全 18 草稿を自動刷新する（Codex 審査 #2）。
     *
     * <p><b>afterCommit</b> なのは 2 つの理由:
     * (1) 価格の書き込みは呼び出し元の事務の<b>後半</b>で行われるので、
     * この時点（入口を通った直後）に同期で作ると<b>まだ古い価格</b>から草稿を作ってしまう。
     * (2) 草稿の生成失敗（mapping 側の商品に小数価格が居る等）で
     * 価格変更そのものを巻き戻さないため。COMMIT 前に混ぜると一蓮托生になる。</p>
     */
    private void scheduleDraftRefreshAfterCommit() {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            return;   // 事務外から呼ばれることは無い（@Transactional）が、防御的に無視
        }
        // 同じ事務で複数回入口を通っても刷新は 1 回でよい
        if (Boolean.TRUE.equals(TransactionSynchronizationManager.getResourceMap().get(DRAFT_REFRESH_MARKER))) {
            return;
        }
        TransactionSynchronizationManager.bindResource(DRAFT_REFRESH_MARKER, Boolean.TRUE);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                drafts.tryAutoRefresh("order_ui");
            }

            @Override
            public void afterCompletion(int status) {
                TransactionSynchronizationManager.unbindResourceIfPossible(DRAFT_REFRESH_MARKER);
            }
        });
    }

    private static final Object DRAFT_REFRESH_MARKER = new Object() {
        @Override
        public String toString() {
            return "publicPriceDraftRefreshScheduled";
        }
    };

    private long bumpGlobalPriceVersion() {
        Long v = jdbc.queryForObject(
                "UPDATE controlled_price_state SET global_price_version = global_price_version + 1, "
                        + "updated_at = now() WHERE id = 1 RETURNING global_price_version", Long.class);
        return v == null ? 0L : v;
    }
}
