package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.entity.Slip;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 伝票PDFの名前。ダウンロード(slipFilename)と印刷ダイアログの既定ファイル名の
 * 元になる PDF メタデータ(documentTitle)は同じ規則を共有する — 2026-08-21 の
 * 裁定でダウンロード側だけ直り、印刷(iframe + window.print())側が同じ生成物を
 * 持たないまま取り残されていた(2026-08-24 大王の指摘)。
 */
class PdfFilenameUtilTest {

    @Nested
    @DisplayName("documentTitle — PDF内部Titleメタデータ。拡張子は付けない")
    class DocumentTitle {
        @Test
        @DisplayName("買い伝票")
        void purchase() {
            assertThat(PdfFilenameUtil.documentTitle("PURCHASE", 90034, LocalDateTime.of(2026, 8, 24, 1, 58)))
                    .isEqualTo("買い伝票_90034_20260824");
        }

        @Test
        @DisplayName("売り伝票")
        void sale() {
            assertThat(PdfFilenameUtil.documentTitle("SALE", 90035, LocalDateTime.of(2026, 8, 24, 1, 58)))
                    .isEqualTo("売り伝票_90035_20260824");
        }

        @Test
        @DisplayName("旧スナップショット等で slipType が無ければ仕入扱い")
        void nullSlipTypeIsPurchase() {
            assertThat(PdfFilenameUtil.documentTitle(null, 90034, LocalDateTime.of(2026, 8, 24, 1, 58)))
                    .isEqualTo("買い伝票_90034_20260824");
        }

        @Test
        @DisplayName("日付が無ければ空文字のまま(推測しない)")
        void nullDate() {
            assertThat(PdfFilenameUtil.documentTitle("PURCHASE", 90034, null))
                    .isEqualTo("買い伝票_90034_");
        }
    }

    @Nested
    @DisplayName("slipFilename — ダウンロード用。documentTitle + 拡張子")
    class SlipFilename {
        @Test
        @DisplayName("伝票番号があれば伝票番号を使う")
        void withSlipNo() {
            Slip slip = new Slip();
            slip.setId(1L);
            slip.setSlipNo(90034);
            slip.setSlipType("PURCHASE");
            slip.setTransactionDate(LocalDateTime.of(2026, 8, 24, 1, 58));

            assertThat(PdfFilenameUtil.slipFilename(slip)).isEqualTo("買い伝票_90034_20260824.pdf");
        }

        @Test
        @DisplayName("伝票番号が未採番なら内部IDで代える")
        void fallsBackToInternalId() {
            Slip slip = new Slip();
            slip.setId(123L);
            slip.setSlipType("SALE");
            slip.setTransactionDate(LocalDateTime.of(2026, 8, 24, 1, 58));

            assertThat(PdfFilenameUtil.slipFilename(slip)).isEqualTo("売り伝票_123_20260824.pdf");
        }

        @Test
        @DisplayName("再印刷は _reprint を付ける")
        void reprintSuffix() {
            Slip slip = new Slip();
            slip.setId(1L);
            slip.setSlipNo(90034);
            slip.setSlipType("PURCHASE");
            slip.setTransactionDate(LocalDateTime.of(2026, 8, 24, 1, 58));

            assertThat(PdfFilenameUtil.slipFilename(slip, true)).isEqualTo("買い伝票_90034_20260824_reprint.pdf");
        }

        @Test
        @DisplayName("slip が null でも例外を投げず素っ気ない既定名を返す")
        void nullSlip() {
            assertThat(PdfFilenameUtil.slipFilename(null)).isEqualTo("伝票.pdf");
            assertThat(PdfFilenameUtil.slipFilename(null, true)).isEqualTo("伝票_reprint.pdf");
        }
    }
}
