package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.PriceAlert;
import com.scrapmetalrecycling.mapper.PriceAlertMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 競合価格の変動アラートを同じ日に二重に INSERT しない。
 *
 * <p>本番 2026-11-20: 09:30 の定時取得が記録したアラートと同じものを、画面の「今すぐ取得」が
 * もう一度 INSERT した。uk_price_alert_daily に当たった DuplicateKeyException は Java では
 * catch されていたが、PostgreSQL はその時点でトランザクションを abort しており、次の SQL が
 * 25P02（current transaction is aborted）で落ち、取得全体が 500 になった。
 * catch では守れないので、<b>INSERT そのものを打たない</b>ことをここで固定する。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("競合価格: 同じ日の同じ値動きアラートは INSERT しない（25P02 で取得全体が落ちた）")
class CompetitorPriceAlertDedupTest {

    @Mock
    private PriceAlertMapper alertMapper;

    private CompetitorPriceScraperService newService() {
        return new CompetitorPriceScraperService(null, null, alertMapper, null, null, null);
    }

    @Test
    @DisplayName("既に同じアラートがあれば INSERT を打たない（ロックしてから確かめる）")
    void existingAlertIsNotInsertedAgain() {
        when(alertMapper.countMatching(eq(LocalDate.now()), eq("COMPETITOR"), eq("新栄通商"),
                eq("ピカ線"), any(), any())).thenReturn(1);

        newService().checkCompetitorPriceAlert("SHINEI", "特1号銅線", "ピカ線",
                new BigDecimal("1500"), new BigDecimal("1600"));

        verify(alertMapper).lockSignature(anyString());
        verify(alertMapper, never()).insert(any(PriceAlert.class));
    }

    @Test
    @DisplayName("まだ無ければ 1 行記録する")
    void newAlertIsInserted() {
        when(alertMapper.countMatching(any(), any(), any(), any(), any(), any())).thenReturn(0);

        newService().checkCompetitorPriceAlert("SHINEI", "特1号銅線", "ピカ線",
                new BigDecimal("1500"), new BigDecimal("1600"));

        verify(alertMapper).insert(any(PriceAlert.class));
    }

    @Test
    @DisplayName("しきい値未満の値動きは確かめもしない")
    void smallMoveTouchesNothing() {
        newService().checkCompetitorPriceAlert("SHINEI", "特1号銅線", "ピカ線",
                new BigDecimal("1500"), new BigDecimal("1510"));

        verify(alertMapper, never()).lockSignature(anyString());
        verify(alertMapper, never()).insert(any(PriceAlert.class));
    }
}
